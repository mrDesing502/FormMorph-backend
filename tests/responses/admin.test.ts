import { ObjectId } from 'mongodb';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { backfillBlindIndexes } from '../../src/modules/responses/backfill.js';
import { purgeExpired } from '../../src/modules/responses/service.js';
import { env } from '../../src/config/env.js';
import { blindIndex } from '../../src/shared/crypto/blind-index.js';
import { generateOrgDek } from '../../src/shared/crypto/envelope.js';
import { ensureIndexes } from '../../src/shared/indexes.js';
import { clearDb, startTestDb, stopTestDb } from '../helpers/db.js';
import { col, insertMember, insertOrg } from '../helpers/members.js';

beforeAll(async () => {
  await startTestDb();
  await ensureIndexes();
});
afterAll(stopTestDb);
beforeEach(clearDb);

interface Item {
  id: string;
  version: number;
  answers: Record<string, unknown>;
  sensitive?: Record<string, unknown>;
}

const EMAIL = 'ana.lopez@example.com';
const PHONE = '5555-1234';
const DAY_MS = 24 * 60 * 60 * 1000;

const field = (fieldKey: string, type: string, extra: object = {}) => ({
  fieldKey,
  type,
  label: fieldKey,
  ...extra,
});
const fields = [
  field('name', 'short_text'),
  field('email', 'email', { sensitive: true }),
  field('phone', 'phone', { sensitive: true }),
  field('email2', 'email', { sensitive: true }),
  field('phone2', 'phone', { sensitive: true }),
];

/** Como los crea el editor: correo y teléfono sin marcar como dato sensible. */
const plainFields = [
  field('name', 'short_text'),
  field('email', 'email'),
  field('phone', 'phone'),
];

async function setupOrg() {
  const orgId = await insertOrg();
  await (
    await col('orgs')
  ).updateOne(
    { _id: new ObjectId(orgId) },
    { $set: { ...generateOrgDek(), limits: { maxForms: 20, maxResponsesPerMonth: 100 } } },
  );
  const member = async (role: 'owner' | 'editor' | 'viewer') => {
    const { userId, token } = await insertMember(orgId, role, `${role}-${orgId}@example.com`);
    return { userId, headers: { Authorization: `Bearer ${token}` } };
  };
  const app = createApp();
  const owner = await member('owner');
  const editor = await member('editor');
  const viewer = await member('viewer');

  const form = async (formFields: object[] = fields) => {
    const created = await request(app)
      .post('/v1/forms')
      .set(owner.headers)
      .send({ title: 'Encuesta' });
    const { id, slug } = created.body as { id: string; slug: string };
    const publish = async () => {
      await request(app)
        .put(`/v1/forms/${id}/draft`)
        .set(owner.headers)
        .send({ fields: formFields, settings: { consentText: 'Acepto' } })
        .expect(200);
      await request(app).post(`/v1/forms/${id}/publish`).set(owner.headers).expect(201);
    };
    await publish();
    const submit = async (answers: object = {}, version = 1) => {
      const res = await request(app)
        .post(`/v1/public/forms/${slug}/responses`)
        .send({
          version,
          answers: { name: 'Ana', email: EMAIL, phone: PHONE, ...answers },
          consent: { given: true },
        })
        .expect(201);
      return (res.body as { id: string }).id;
    };
    return { id, publish, submit };
  };
  return { app, orgId, owner, editor, viewer, form };
}

const responses = async () => col('responses');
const auditEntries = async (action: string) =>
  (await col('audit_log')).find({ action }).toArray();
const age = async (id: string, days: number) =>
  (await responses()).updateOne(
    { _id: new ObjectId(id) },
    { $set: { submittedAt: new Date(Date.now() - days * DAY_MS) } },
  );
const remaining = async () =>
  (await (await responses()).find().toArray()).map((doc) => doc._id.toHexString()).sort();

describe('GET /v1/forms/:id/responses', () => {
  it('pagina por cursor, sin sensitive ni fingerprintHash', async () => {
    const org = await setupOrg();
    const form = await org.form();
    const ids = [await form.submit(), await form.submit(), await form.submit()];

    const url = `/v1/forms/${form.id}/responses`;
    const first = await request(org.app).get(url).query({ limit: 2 }).set(org.viewer.headers);
    expect(first.status).toBe(200);
    const page = first.body as { items: Item[]; nextCursor: string };
    expect(page.items.map((i) => i.id)).toEqual([ids[2], ids[1]]);
    const raw = JSON.stringify(first.body);
    for (const secret of ['sensitive', 'fingerprintHash', 'orgId', '_bi', EMAIL]) {
      expect(raw).not.toContain(secret);
    }

    const second = await request(org.app)
      .get(url)
      .query({ limit: 2, cursor: page.nextCursor })
      .set(org.editor.headers);
    expect(second.body).toMatchObject({ items: [{ id: ids[0] }], nextCursor: null });
  });

  it('filtra por versión y fechas', async () => {
    const org = await setupOrg();
    const form = await org.form();
    const old = await form.submit();
    await age(old, 10);
    await form.publish();
    const recent = await form.submit({}, 2);
    const list = async (query: object) => {
      const res = await request(org.app)
        .get(`/v1/forms/${form.id}/responses`)
        .query(query)
        .set(org.owner.headers)
        .expect(200);
      return (res.body as { items: Item[] }).items.map((i) => i.id);
    };
    const since = new Date(Date.now() - DAY_MS).toISOString();
    expect(await list({ version: 1 })).toEqual([old]);
    expect(await list({ from: since })).toEqual([recent]);
    expect(await list({ to: since })).toEqual([old]);
    await request(org.app)
      .get(`/v1/forms/${form.id}/responses?from=ayer`)
      .set(org.owner.headers)
      .expect(400);
  });

  it('form de otra org o id inválido → 404', async () => {
    const a = await setupOrg();
    const b = await setupOrg();
    const form = await b.form();
    for (const id of [form.id, 'xyz']) {
      await request(a.app).get(`/v1/forms/${id}/responses`).set(a.owner.headers).expect(404);
    }
  });
});

describe('GET /v1/responses/:id', () => {
  it('sin reveal no incluye sensitive ni audita', async () => {
    const org = await setupOrg();
    const id = await (await org.form()).submit();
    const res = await request(org.app).get(`/v1/responses/${id}`).set(org.viewer.headers);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id, answers: { name: 'Ana' } });
    expect(res.body).not.toHaveProperty('sensitive');
    expect(res.body).not.toHaveProperty('fingerprintHash');
    expect(await auditEntries('response.reveal')).toEqual([]);
  });

  it('viewer con reveal=true → 403 sin auditar', async () => {
    const org = await setupOrg();
    const id = await (await org.form()).submit();
    const res = await request(org.app)
      .get(`/v1/responses/${id}?reveal=true`)
      .set(org.viewer.headers);
    expect(res.status).toBe(403);
    expect(await auditEntries('response.reveal')).toEqual([]);
  });

  it.each(['owner', 'editor'] as const)('%s con reveal=true descifra y audita', async (role) => {
    const org = await setupOrg();
    const id = await (await org.form()).submit();
    const res = await request(org.app).get(`/v1/responses/${id}?reveal=true`).set(org[role].headers);
    expect(res.status).toBe(200);
    expect((res.body as Item).sensitive).toEqual({ email: EMAIL, phone: PHONE });

    const [entry, ...rest] = await auditEntries('response.reveal');
    expect(rest).toEqual([]);
    expect(entry).toMatchObject({
      actorId: org[role].userId,
      actorKind: 'org',
      resourceType: 'response',
      resourceId: id,
    });
    expect(entry?.['orgId']).toEqual(new ObjectId(org.orgId));
    expect(JSON.stringify(entry)).not.toContain(EMAIL);
  });

  it('respuesta de otra org o id inválido → 404', async () => {
    const a = await setupOrg();
    const b = await setupOrg();
    const id = await (await b.form()).submit();
    for (const path of [id, `${id}?reveal=true`, 'xyz']) {
      await request(a.app).get(`/v1/responses/${path}`).set(a.owner.headers).expect(404);
    }
    expect(await auditEntries('response.reveal')).toEqual([]);
  });
});

describe('POST /v1/responses/erase', () => {
  it('borra en todos los forms de la org y no en otra org', async () => {
    const a = await setupOrg();
    const b = await setupOrg();
    const first = await a.form();
    const second = await a.form();
    await first.submit();
    await second.submit();
    const otherPerson = await second.submit({ email: 'otro@example.com', phone: '4444-0000' });
    const otherOrg = await (await b.form()).submit();

    const res = await request(a.app)
      .post('/v1/responses/erase')
      .set(a.owner.headers)
      .send({ email: ' ANA.Lopez@example.com ' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ deleted: 2 });
    expect(await remaining()).toEqual([otherPerson, otherOrg].sort());

    const [entry] = await auditEntries('response.erase');
    expect(entry).toMatchObject({ actorId: a.owner.userId, count: 2 });
    expect(JSON.stringify(entry).toLowerCase()).not.toContain(EMAIL);
  });

  it('borra por teléfono o por cualquiera de los dos', async () => {
    const org = await setupOrg();
    const form = await org.form();
    await form.submit({ email: 'uno@example.com' });
    await form.submit({ phone: '4444-0000' });
    const erase = (body: object) =>
      request(org.app).post('/v1/responses/erase').set(org.owner.headers).send(body);
    expect((await erase({ phone: '+502 5555 1234' })).body).toEqual({ deleted: 1 });
    expect((await erase({ email: EMAIL, phone: '1111-1111' })).body).toEqual({ deleted: 1 });
    expect(await remaining()).toEqual([]);
  });

  it('borra por el segundo email o el segundo teléfono, sin tocar otra org', async () => {
    const a = await setupOrg();
    const b = await setupOrg();
    const form = await a.form();
    const otherForm = await b.form();
    const second = { email2: 'tutor@example.com', phone2: '3333-2222' };
    const byEmail = await form.submit(second);
    const byPhone = await form.submit({ email2: 'jefe@example.com', phone2: '2222-1111' });
    const untouched = await form.submit();
    const otherOrg = await otherForm.submit(second);
    const otherOrgPhone = await otherForm.submit({ phone2: '2222-1111' });
    const erase = (body: object) =>
      request(a.app).post('/v1/responses/erase').set(a.owner.headers).send(body);

    expect((await erase({ email: 'Tutor@example.com' })).body).toEqual({ deleted: 1 });
    expect(await remaining()).not.toContain(byEmail);
    expect((await erase({ phone: '+502 2222 1111' })).body).toEqual({ deleted: 1 });
    expect(await remaining()).not.toContain(byPhone);
    expect(await remaining()).toEqual([untouched, otherOrg, otherOrgPhone].sort());
  });

  it('sigue borrando documentos antiguos con `_bi.email` como string', async () => {
    const org = await setupOrg();
    const id = await (await org.form()).submit();
    await (
      await responses()
    ).updateOne(
      { _id: new ObjectId(id) },
      { $set: { 'sensitive._bi': { email: blindIndex(org.orgId, 'email', EMAIL) } } },
    );
    const res = await request(org.app)
      .post('/v1/responses/erase')
      .set(org.owner.headers)
      .send({ email: EMAIL });
    expect(res.body).toEqual({ deleted: 1 });
    expect(await remaining()).toEqual([]);
  });

  it('borra también por email o teléfono de preguntas no sensibles, sin tocar otra org', async () => {
    const a = await setupOrg();
    const b = await setupOrg();
    const plain = await a.form(plainFields);
    const sealed = await a.form();
    await plain.submit();
    await sealed.submit();
    await plain.submit({ email: 'uno@example.com', phone: '3333-2222' });
    const other = await plain.submit({ email: 'otro@example.com', phone: '4444-0000' });
    const otherOrg = await (await b.form(plainFields)).submit();
    const erase = (body: object) =>
      request(a.app).post('/v1/responses/erase').set(a.owner.headers).send(body);

    expect((await erase({ email: ' ANA.Lopez@example.com' })).body).toEqual({ deleted: 2 });
    expect((await erase({ phone: '+502 3333 2222' })).body).toEqual({ deleted: 1 });
    expect(await remaining()).toEqual([other, otherOrg].sort());
  });

  it('una respuesta sin datos sensibles no muestra el índice al revelarla', async () => {
    const org = await setupOrg();
    const id = await (await org.form(plainFields)).submit();
    const res = await request(org.app)
      .get(`/v1/responses/${id}?reveal=true`)
      .set(org.owner.headers);
    expect((res.body as Item).sensitive).toEqual({});
    expect(JSON.stringify(res.body)).not.toContain('_bi');
  });

  it('solo owner; sin email ni teléfono → 400', async () => {
    const org = await setupOrg();
    await (await org.form()).submit();
    for (const headers of [org.editor.headers, org.viewer.headers]) {
      await request(org.app)
        .post('/v1/responses/erase')
        .set(headers)
        .send({ email: EMAIL })
        .expect(403);
    }
    for (const body of [{}, { email: '' }, { phone: 'abc' }]) {
      await request(org.app)
        .post('/v1/responses/erase')
        .set(org.owner.headers)
        .send(body)
        .expect(400);
    }
    expect(await remaining()).toHaveLength(1);
  });
});

describe('backfillBlindIndexes', () => {
  const setIndex = async (id: string, update: object) =>
    (await responses()).updateOne({ _id: new ObjectId(id) }, update);
  const indexOf = async (id: string) => {
    const doc = await (await responses()).findOne({ _id: new ObjectId(id) });
    return (doc?.['sensitive'] as Record<string, unknown>)['_bi'];
  };

  it('indexa lo guardado antes, sensible o no, y repetirlo no cambia nada', async () => {
    const a = await setupOrg();
    const b = await setupOrg();
    const plain = await (await a.form(plainFields)).submit();
    const sealed = await (await a.form()).submit({ email2: 'tutor@example.com' });
    const otherOrg = await (await b.form(plainFields)).submit();
    const expected = await Promise.all([plain, sealed, otherOrg].map(indexOf));
    // Así quedaban: sin índice, o con uno solo y como string.
    await setIndex(plain, { $set: { sensitive: {} } });
    await setIndex(otherOrg, { $set: { sensitive: {} } });
    await setIndex(sealed, {
      $set: { 'sensitive._bi': { email: blindIndex(a.orgId, 'email', EMAIL) } },
    });

    expect(await backfillBlindIndexes()).toEqual({ scanned: 3, updated: 3 });
    expect(await Promise.all([plain, sealed, otherOrg].map(indexOf))).toEqual(expected);
    expect(await backfillBlindIndexes()).toEqual({ scanned: 3, updated: 0 });

    const res = await request(a.app)
      .post('/v1/responses/erase')
      .set(a.owner.headers)
      .send({ email: EMAIL });
    expect(res.body).toEqual({ deleted: 2 });
    expect(await remaining()).toEqual([otherOrg]);
  });

  it('conserva los índices que ya había y no toca el resto del documento', async () => {
    const org = await setupOrg();
    const id = await (await org.form(plainFields)).submit();
    await setIndex(id, { $set: { 'sensitive._bi': { email: ['previo'] } } });
    const before = await (await responses()).findOne({ _id: new ObjectId(id) });
    await backfillBlindIndexes();
    const after = await (await responses()).findOne({ _id: new ObjectId(id) });
    expect(after).toEqual({
      ...before,
      sensitive: {
        _bi: {
          email: ['previo', blindIndex(org.orgId, 'email', EMAIL)],
          phone: [blindIndex(org.orgId, 'phone', PHONE)],
        },
      },
    });
  });
});

describe('retención', () => {
  const patch = (org: Awaited<ReturnType<typeof setupOrg>>, body: object, role = org.owner) =>
    request(org.app).patch('/v1/org/settings').set(role.headers).send(body);

  it('PATCH settings: solo owner y entero de 1 a 3650 o null', async () => {
    const org = await setupOrg();
    await patch(org, { retentionDays: 30 }, org.editor).expect(403);
    for (const retentionDays of [0, -1, 1.5, 3651, '30', undefined]) {
      await patch(org, { retentionDays }).expect(400);
    }
    const doc = async () => (await col('orgs')).findOne({ _id: new ObjectId(org.orgId) });
    expect((await patch(org, { retentionDays: 30 })).body).toEqual({ retentionDays: 30 });
    expect((await doc())?.['retentionDays']).toBe(30);
    expect((await patch(org, { retentionDays: null })).body).toEqual({ retentionDays: null });
    expect(await doc()).not.toHaveProperty('retentionDays');
  });

  it('purgeExpired borra solo lo vencido de las orgs con retentionDays', async () => {
    const a = await setupOrg();
    const b = await setupOrg();
    const formA = await a.form();
    const expired = await formA.submit();
    const fresh = await formA.submit();
    const untouched = await (await b.form()).submit();
    await age(expired, 31);
    await age(fresh, 29);
    await age(untouched, 400);
    await patch(a, { retentionDays: 30 }).expect(200);

    expect(await purgeExpired(new Date())).toEqual({ deleted: 1 });
    expect(await remaining()).toEqual([fresh, untouched].sort());
    const [entry] = await auditEntries('response.purge');
    expect(entry).toMatchObject({ actorKind: 'system', count: 1 });
  });

  it('el cron exige CRON_SECRET', async () => {
    const org = await setupOrg();
    const id = await (await org.form()).submit();
    await age(id, 2);
    await patch(org, { retentionDays: 1 }).expect(200);
    const run = (authorization?: string) => {
      const req = request(org.app).get('/api/cron/purge');
      return authorization === undefined ? req : req.set('Authorization', authorization);
    };
    for (const header of [undefined, 'Bearer malo', `Bearer ${env.CRON_SECRET}x`, env.CRON_SECRET]) {
      expect((await run(header)).status).toBe(401);
    }
    expect(await remaining()).toEqual([id]);

    const res = await run(`Bearer ${env.CRON_SECRET}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ deleted: 1 });
    expect(await remaining()).toEqual([]);
  });
});
