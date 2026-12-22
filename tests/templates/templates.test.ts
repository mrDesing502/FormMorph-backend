import { ObjectId } from 'mongodb';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SEED_TEMPLATES } from '../../scripts/templates-data.js';
import { createApp } from '../../src/app.js';
import { upsertTemplateByTitle } from '../../src/modules/templates/service.js';
import { signAccessToken } from '../../src/shared/auth/jwt.js';
import { clearDb, startTestDb, stopTestDb } from '../helpers/db.js';
import { col, insertMember, insertOrg } from '../helpers/members.js';

beforeAll(startTestDb);
afterAll(stopTestDb);
beforeEach(clearDb);

interface Field {
  fieldKey: string;
  label: string;
  options?: string[];
}

interface ResBody {
  id: string;
  title: string;
  status: string;
  anonymous: boolean;
  description?: string;
  fields: Field[];
  draft: { fields: Field[]; settings: object };
  items: ResBody[];
  nextCursor: string | null;
  error: { code: string };
}

type Method = 'get' | 'post' | 'put' | 'delete';

async function api(method: Method, path: string, token: string, body?: object) {
  const req = request(createApp())[method](`/v1${path}`).set('Authorization', `Bearer ${token}`);
  const res = await (body ? req.send(body) : req);
  return { status: res.status, body: res.body as ResBody };
}

const superToken = () =>
  signAccessToken({ sub: new ObjectId().toHexString(), kind: 'platform' });

async function setup(maxForms = 20, role: 'owner' | 'editor' | 'viewer' = 'editor') {
  const orgId = await insertOrg();
  await (await col('orgs')).updateOne(
    { _id: new ObjectId(orgId) },
    { $set: { limits: { maxForms, maxResponsesPerMonth: 100 } } },
  );
  const member = await insertMember(orgId, role, `${orgId}@example.com`);
  return { orgId, token: member.token };
}

const template = (extra: object = {}) => ({
  title: 'CSAT',
  industry: 'soporte',
  description: 'Satisfacción',
  fields: [
    { fieldKey: 'canal', type: 'single_choice', label: 'Canal', options: ['web', 'local'] },
    {
      fieldKey: 'motivo',
      type: 'long_text',
      label: 'Motivo',
      visibleIf: { fieldKey: 'canal', op: 'answered' },
    },
  ],
  ...extra,
});

async function publishTemplate(token: string, extra: object = {}) {
  const res = await api('post', '/platform/templates', token, template(extra));
  expect(res.status).toBe(201);
  return res.body.id;
}

describe('plantillas: superadmin', () => {
  it('crea, reemplaza y borra', async () => {
    const admin = await superToken();
    const { token } = await setup();
    const id = await publishTemplate(admin);

    const { description, ...replacement } = template({ title: 'CSAT 2' });
    expect(description).toBeDefined();
    const updated = await api('put', `/platform/templates/${id}`, admin, replacement);
    expect(updated.status).toBe(200);
    expect(updated.body.title).toBe('CSAT 2');
    expect(updated.body).not.toHaveProperty('description');

    expect((await api('delete', `/platform/templates/${id}`, admin)).status).toBe(204);
    expect((await api('get', '/templates', token)).body.items).toEqual([]);
  });

  it('valida los campos igual que el borrador de un form', async () => {
    const admin = await superToken();
    const text = { fieldKey: 'a', type: 'short_text', label: 'A' };
    const cases: [object[], string][] = [
      [[text, text], 'DUPLICATE_FIELD_KEY'],
      [[{ ...text, visibleIf: { fieldKey: 'b', op: 'answered' } }], 'INVALID_CONDITION'],
      [[{ ...text, type: 'otro' }], 'VALIDATION_ERROR'],
      [[], 'VALIDATION_ERROR'],
    ];
    const id = await publishTemplate(admin);
    for (const [fields, code] of cases) {
      for (const res of [
        await api('post', '/platform/templates', admin, template({ fields })),
        await api('put', `/platform/templates/${id}`, admin, template({ fields })),
      ]) {
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe(code);
      }
    }
  });

  it('lista con filtro por industry y cursor', async () => {
    const admin = await superToken();
    const first = await publishTemplate(admin);
    await publishTemplate(admin, { title: 'NPS', industry: 'agencia' });
    const third = await publishTemplate(admin, { title: 'CSAT 2' });

    const page = await api('get', '/platform/templates?industry=soporte&limit=1', admin);
    expect(page.status).toBe(200);
    expect(page.body.items.map((t) => t.id)).toEqual([third]);
    const next = await api(
      'get',
      `/platform/templates?industry=soporte&limit=1&cursor=${page.body.nextCursor}`,
      admin,
    );
    expect(next.body.items.map((t) => t.id)).toEqual([first]);
    expect(next.body.nextCursor).toBeNull();

    expect((await api('get', '/platform/templates', admin)).body.items).toHaveLength(3);
  });

  it('id inválido o inexistente → 404', async () => {
    const admin = await superToken();
    const { token } = await setup();
    for (const id of ['no-es-un-id', new ObjectId().toHexString()]) {
      const attempts = [
        await api('put', `/platform/templates/${id}`, admin, template()),
        await api('delete', `/platform/templates/${id}`, admin),
        await api('post', `/templates/${id}/clone`, token),
      ];
      for (const res of attempts) {
        expect(res.status).toBe(404);
        expect(res.body.error.code).toBe('NOT_FOUND');
      }
    }
  });

  it('un token de org no puede usar las rutas de plataforma', async () => {
    const admin = await superToken();
    const { token } = await setup(20, 'owner');
    const id = await publishTemplate(admin);
    const attempts = [
      await api('get', '/platform/templates', token),
      await api('post', '/platform/templates', token, template()),
      await api('put', `/platform/templates/${id}`, token, template({ title: 'Robada' })),
      await api('delete', `/platform/templates/${id}`, token),
    ];
    for (const res of attempts) expect(res.status).toBe(401);
    expect((await request(createApp()).get('/v1/platform/templates')).status).toBe(401);
    expect((await api('get', '/templates', token)).body.items.map((t) => t.title)).toEqual(['CSAT']);
  });
});

describe('plantillas: organización', () => {
  it('lista con filtro por industry y cursor, también como viewer', async () => {
    const admin = await superToken();
    const { token } = await setup(20, 'viewer');
    const first = await publishTemplate(admin);
    await publishTemplate(admin, { title: 'NPS', industry: 'agencia' });
    const third = await publishTemplate(admin, { title: 'CSAT 2' });

    const page = await api('get', '/templates?industry=soporte&limit=1', token);
    expect(page.status).toBe(200);
    expect(page.body.items.map((t) => t.id)).toEqual([third]);
    const next = await api(
      'get',
      `/templates?industry=soporte&limit=1&cursor=${page.body.nextCursor}`,
      token,
    );
    expect(next.body.items.map((t) => t.id)).toEqual([first]);
    expect(next.body.nextCursor).toBeNull();

    expect((await api('get', '/templates', token)).body.items).toHaveLength(3);
    expect((await api('get', '/templates?cursor=x', token)).status).toBe(400);
    expect((await api('get', '/templates?industry=a&industry=b', token)).status).toBe(400);
    expect((await api('post', `/templates/${first}/clone`, token)).status).toBe(403);
  });

  it('clonar crea un borrador en la org que lo pide; editarlo no toca la plantilla', async () => {
    const admin = await superToken();
    const a = await setup();
    const b = await setup();
    const id = await publishTemplate(admin);

    const clone = await api('post', `/templates/${id}/clone`, a.token);
    expect(clone.status).toBe(201);
    expect(clone.body).toMatchObject({ title: 'CSAT', status: 'draft', anonymous: false });
    expect(clone.body.draft.fields.map((f) => f.fieldKey)).toEqual(['canal', 'motivo']);
    expect((await api('get', `/forms/${clone.body.id}`, a.token)).status).toBe(200);
    expect((await api('get', `/forms/${clone.body.id}`, b.token)).status).toBe(404);

    const [canal] = clone.body.draft.fields;
    const fields = [{ ...canal, label: 'Otro', options: ['x'] }];
    const saved = await api('put', `/forms/${clone.body.id}/draft`, a.token, { fields });
    expect(saved.status).toBe(200);

    const [stored] = (await api('get', '/templates', a.token)).body.items;
    expect(stored?.fields).toHaveLength(2);
    expect(stored?.fields[0]).toMatchObject({ label: 'Canal', options: ['web', 'local'] });
  });

  it('clonar respeta maxForms → 403 LIMIT_REACHED', async () => {
    const admin = await superToken();
    const { token } = await setup(1);
    const id = await publishTemplate(admin);
    expect((await api('post', `/templates/${id}/clone`, token)).status).toBe(201);
    const res = await api('post', `/templates/${id}/clone`, token);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('LIMIT_REACHED');
    expect(await (await col('forms')).countDocuments()).toBe(1);
  });
});

describe('seed de plantillas', () => {
  it('es idempotente y sus 4 plantillas se pueden clonar', async () => {
    const { token } = await setup();
    for (let run = 0; run < 2; run++) {
      for (const input of SEED_TEMPLATES) await upsertTemplateByTitle(input);
    }
    const { items } = (await api('get', '/templates', token)).body;
    expect(items).toHaveLength(4);
    for (const { id } of items) {
      expect((await api('post', `/templates/${id}/clone`, token)).status).toBe(201);
    }
  });
});
