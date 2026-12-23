import { ObjectId } from 'mongodb';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { blindIndex } from '../../src/shared/crypto/blind-index.js';
import { decryptValue, generateOrgDek, getOrgDek } from '../../src/shared/crypto/envelope.js';
import { ensureIndexes } from '../../src/shared/indexes.js';
import { clearDb, startTestDb, stopTestDb } from '../helpers/db.js';
import { col, insertMember, insertOrg } from '../helpers/members.js';

beforeAll(async () => {
  await startTestDb();
  await ensureIndexes();
});
afterAll(stopTestDb);
beforeEach(clearDb);

interface ResBody {
  id: string;
  version: number;
  fields: { fieldKey: string }[];
  consentText?: string | null;
  error: { code: string; details?: { fieldKey: string; code: string }[] };
}

const EMAIL = 'ana.lopez@example.com';

const field = (fieldKey: string, type = 'short_text', extra: object = {}) => ({
  fieldKey,
  type,
  label: fieldKey,
  ...extra,
});
const sensitiveFields = [
  field('rating', 'nps'),
  field('email', 'email', { sensitive: true }),
  field('phone', 'phone', { sensitive: true }),
];

async function publishForm(
  fields: object[] = [field('name')],
  { anonymous = false, maxResponsesPerMonth = 100 } = {},
) {
  const orgId = await insertOrg();
  await (
    await col('orgs')
  ).updateOne(
    { _id: new ObjectId(orgId) },
    { $set: { ...generateOrgDek(), limits: { maxForms: 20, maxResponsesPerMonth } } },
  );
  const { token } = await insertMember(orgId, 'editor', `${orgId}@example.com`);
  const app = createApp();
  const auth = { Authorization: `Bearer ${token}` };
  const created = await request(app)
    .post('/v1/forms')
    .set(auth)
    .send({ title: 'Encuesta', anonymous });
  const { id, slug } = created.body as { id: string; slug: string };
  const publish = async (next: object[]) => {
    await request(app)
      .put(`/v1/forms/${id}/draft`)
      .set(auth)
      .send({ fields: next, settings: { consentText: 'Acepto' } })
      .expect(200);
    await request(app).post(`/v1/forms/${id}/publish`).set(auth).expect(201);
  };
  await publish(fields);
  const setForm = async (changes: object) =>
    (await col('forms')).updateOne({ _id: new ObjectId(id) }, { $set: changes });
  return { app, orgId, id, slug, publish, setForm };
}

type Published = Awaited<ReturnType<typeof publishForm>>;

async function submit({ app, slug }: Published, body: object = {}) {
  const res = await request(app)
    .post(`/v1/public/forms/${slug}/responses`)
    .set('User-Agent', 'tablet')
    .send({ version: 1, answers: { name: 'Ana' }, ...body });
  return { status: res.status, body: res.body as ResBody };
}

async function getPublic({ app, slug }: Published) {
  const res = await request(app).get(`/v1/public/forms/${slug}`);
  return { status: res.status, body: res.body as ResBody };
}

const stored = async () => (await col('responses')).find({}, { sort: { _id: 1 } }).toArray();

describe('GET público', () => {
  it('devuelve la última versión sin datos internos', async () => {
    const form = await publishForm();
    await form.publish([field('name'), field('extra')]);
    const res = await getPublic(form);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(['fields', 'title', 'version']);
    expect(res.body.version).toBe(2);
    expect(res.body.fields.map((f) => f.fieldKey)).toEqual(['name', 'extra']);
  });

  it('incluye consentText si hay campos sensibles', async () => {
    const res = await getPublic(await publishForm(sensitiveFields));
    expect(res.body.consentText).toBe('Acepto');
  });

  it('slug inexistente o formulario sin publicar → 404', async () => {
    const form = await publishForm();
    expect((await getPublic({ ...form, slug: 'noexiste00' })).status).toBe(404);
    await form.setForm({ currentVersion: 0, status: 'draft' });
    expect((await getPublic(form)).status).toBe(404);
    expect((await submit(form)).status).toBe(404);
  });
});

describe('envío público', () => {
  it('una respuesta con la versión 1 después de publicar la 2 se guarda con version 1', async () => {
    const form = await publishForm();
    await form.publish([field('name'), field('extra', 'short_text', { required: true })]);
    const res = await submit(form);
    expect(res.status).toBe(201);
    expect(Object.keys(res.body)).toEqual(['id']);
    const [doc] = await stored();
    expect(doc).toMatchObject({ version: 1, answers: { name: 'Ana' }, consent: null });
    expect(doc?.['orgId']).toEqual(new ObjectId(form.orgId));
  });

  it('versión que no existe → 404 VERSION_NOT_FOUND', async () => {
    const res = await submit(await publishForm(), { version: 2 });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('VERSION_NOT_FOUND');
  });

  it('respuestas inválidas → 400 con los errores por campo', async () => {
    const form = await publishForm([field('score', 'nps', { required: true })]);
    const res = await submit(form, { answers: { score: 11 } });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({
      code: 'VALIDATION_ERROR',
      details: [{ fieldKey: 'score', code: 'INVALID' }],
    });
    expect(await stored()).toEqual([]);
  });

  it('descarta un campo oculto y uno desconocido', async () => {
    const visibleIf = { fieldKey: 'name', op: 'eq', value: 'otro' };
    const form = await publishForm([field('name'), field('why', 'short_text', { visibleIf })]);
    await submit(form, { answers: { name: 'Ana', why: 'oculto', $where: '1' } });
    expect((await stored())[0]?.['answers']).toEqual({ name: 'Ana' });
  });

  it('cifra los sensibles: nada en claro en el documento, con blind index y consentimiento', async () => {
    const form = await publishForm(sensitiveFields);
    const res = await submit(form, {
      answers: { rating: 9, email: EMAIL, phone: '5555-1234' },
      consent: { given: true, marketing: true },
    });
    expect(res.status).toBe(201);
    const [doc] = await stored();
    const raw = JSON.stringify(doc);
    expect(raw).not.toContain(EMAIL);
    expect(raw).not.toContain('5555-1234');
    expect(doc?.['answers']).toEqual({ rating: 9 });
    expect(doc?.['consent']).toMatchObject({
      given: true,
      marketing: true,
      text: 'Acepto',
      version: 1,
      timestamp: expect.any(Date) as Date,
    });
    const sensitive = doc?.['sensitive'] as Record<string, string>;
    expect(sensitive['_bi']).toEqual({
      email: [blindIndex(form.orgId, 'email', EMAIL)],
      phone: [blindIndex(form.orgId, 'phone', '50255551234')],
    });
    const org = await (await col('orgs')).findOne({ _id: new ObjectId(form.orgId) });
    const dek = getOrgDek(org as unknown as Parameters<typeof getOrgDek>[0]);
    expect(decryptValue(dek, sensitive['email'] ?? '')).toBe(EMAIL);
  });

  it('teléfono sensible sin dígitos → 400 en ese campo', async () => {
    const form = await publishForm(sensitiveFields);
    const res = await submit(form, { answers: { phone: 'abc' }, consent: { given: true } });
    expect(res.status).toBe(400);
    expect(res.body.error.details?.[0]?.fieldKey).toBe('phone');
  });

  it('teléfono no sensible sin dígitos: se acepta y no se indexa', async () => {
    const form = await publishForm([field('phone', 'phone')]);
    expect((await submit(form, { answers: { phone: 'abc' } })).status).toBe(201);
    expect((await stored())[0]).toMatchObject({ answers: { phone: 'abc' }, sensitive: {} });
  });

  const twoOfEach = [
    ...sensitiveFields,
    field('email2', 'email', { sensitive: true }),
    field('phone2', 'phone', { sensitive: true }),
  ];

  it('indexa todos los email y teléfonos sensibles, sin repetidos', async () => {
    const form = await publishForm(twoOfEach);
    const answers = {
      email: EMAIL,
      phone: '5555-1234',
      email2: 'ANA.Lopez@example.com',
      phone2: '4444-0000',
    };
    expect((await submit(form, { answers, consent: { given: true } })).status).toBe(201);
    const sensitive = (await stored())[0]?.['sensitive'] as Record<string, unknown>;
    expect(sensitive['_bi']).toEqual({
      email: [blindIndex(form.orgId, 'email', EMAIL)],
      phone: [
        blindIndex(form.orgId, 'phone', '55551234'),
        blindIndex(form.orgId, 'phone', '44440000'),
      ],
    });
  });

  it('segundo teléfono sensible sin dígitos → 400 en ese campo', async () => {
    const form = await publishForm(twoOfEach);
    const answers = { phone: '5555-1234', phone2: 'abc' };
    const res = await submit(form, { answers, consent: { given: true } });
    expect(res.status).toBe(400);
    expect(res.body.error.details?.[0]?.fieldKey).toBe('phone2');
    expect(await stored()).toEqual([]);
  });

  it.each([undefined, { given: false }])('sin consentimiento (%o) → 400', async (consent) => {
    const form = await publishForm(sensitiveFields);
    const res = await submit(form, { answers: { email: EMAIL }, consent });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('CONSENT_REQUIRED');
    expect(await stored()).toEqual([]);
  });

  it('el honeypot responde 201 como uno real y no guarda', async () => {
    const res = await submit(await publishForm(), { website: 'http://spam.example' });
    expect(res.status).toBe(201);
    expect(Object.keys(res.body)).toEqual(['id']);
    expect(res.body.id).toMatch(/^[0-9a-f]{24}$/);
    expect(await stored()).toEqual([]);
  });

  it('marca possibleDuplicate en el segundo envío del mismo dispositivo en 24 h', async () => {
    const form = await publishForm();
    await submit(form);
    await submit(form);
    const docs = await stored();
    expect(docs.map((d) => d['possibleDuplicate'] as boolean)).toEqual([false, true]);
    expect(docs[0]?.['fingerprintHash']).toEqual(expect.any(String));

    await (
      await col('responses')
    ).updateMany({}, { $set: { submittedAt: new Date(Date.now() - 25 * 60 * 60 * 1000) } });
    await submit(form);
    expect((await stored())[2]?.['possibleDuplicate']).toBe(false);
  });

  it('un formulario anónimo no guarda fingerprintHash', async () => {
    const form = await publishForm([field('name')], { anonymous: true });
    await submit(form);
    await submit(form);
    for (const doc of await stored()) {
      expect(doc).not.toHaveProperty('fingerprintHash');
      expect(doc['possibleDuplicate']).toBe(false);
    }
  });

  it('el 11.º envío en un minuto → 429', async () => {
    const form = await publishForm();
    for (let i = 0; i < 10; i += 1) expect((await submit(form)).status).toBe(201);
    const res = await submit(form);
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
  });
});

describe('cierres → 410', () => {
  async function expectGone(form: Published, code: string) {
    for (const res of [await getPublic(form), await submit(form)]) {
      expect(res.status).toBe(410);
      expect(res.body.error.code).toBe(code);
    }
  }

  it('organización suspendida', async () => {
    const form = await publishForm();
    await (
      await col('orgs')
    ).updateOne({ _id: new ObjectId(form.orgId) }, { $set: { status: 'suspended' } });
    await expectGone(form, 'ORG_SUSPENDED');
  });

  it('closesAt vencido', async () => {
    const form = await publishForm();
    await form.setForm({ closesAt: new Date(Date.now() - 1000) });
    await expectGone(form, 'FORM_CLOSED');
  });

  it('formulario archivado', async () => {
    const form = await publishForm();
    await form.setForm({ status: 'archived' });
    await expectGone(form, 'FORM_CLOSED');
  });

  it('cupo del formulario lleno', async () => {
    const form = await publishForm();
    await form.setForm({ maxResponses: 1 });
    expect((await submit(form)).status).toBe(201);
    await expectGone(form, 'LIMIT_REACHED');
    expect(await stored()).toHaveLength(1);
  });

  it('cupo mensual de la organización lleno', async () => {
    const form = await publishForm([field('name')], { maxResponsesPerMonth: 1 });
    expect((await submit(form)).status).toBe(201);
    await expectGone(form, 'LIMIT_REACHED');
  });

  it('envíos simultáneos no exceden el cupo', async () => {
    const form = await publishForm();
    await form.setForm({ maxResponses: 2 });
    await Promise.all(Array.from({ length: 6 }, () => submit(form)));
    expect((await stored()).length).toBeLessThanOrEqual(2);
  });
});
