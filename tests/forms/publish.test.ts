import { Collection, ObjectId } from 'mongodb';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { buildJsonSchema } from '../../src/modules/forms/json-schema.js';
import { ensureIndexes } from '../../src/shared/indexes.js';
import { clearDb, startTestDb, stopTestDb } from '../helpers/db.js';
import { col, insertMember, insertOrg } from '../helpers/members.js';

beforeAll(async () => {
  await startTestDb();
  await ensureIndexes();
});
afterAll(stopTestDb);
beforeEach(clearDb);
afterEach(() => {
  vi.restoreAllMocks();
});

interface ResBody {
  id: string;
  version: number;
  status: string;
  currentVersion: number;
  items: { version: number }[];
  nextCursor: string | null;
  fields: { fieldKey: string }[];
  jsonSchema: { properties: Record<string, unknown> };
  settings: { consentText?: string };
  error: { code: string };
}

type Method = 'get' | 'post' | 'put' | 'patch';

async function api(method: Method, path: string, token: string, body?: object) {
  const agent = request(createApp());
  const req = agent[method](`/v1/forms${path}`).set('Authorization', `Bearer ${token}`);
  const res = await (body ? req.send(body) : req);
  return { status: res.status, body: res.body as ResBody };
}

async function setup() {
  const orgId = await insertOrg();
  await (await col('orgs')).updateOne(
    { _id: new ObjectId(orgId) },
    { $set: { limits: { maxForms: 20, maxResponsesPerMonth: 100 } } },
  );
  const member = await insertMember(orgId, 'editor', `${orgId}@example.com`);
  return { orgId, token: member.token };
}

const text = (fieldKey: string, extra: object = {}) => ({
  fieldKey,
  type: 'short_text',
  label: fieldKey,
  ...extra,
});

async function createWithFields(token: string, fields: object[] = [text('a')]) {
  const { body } = await api('post', '', token, { title: 'Encuesta' });
  if (fields.length > 0) await api('put', `/${body.id}/draft`, token, { fields });
  return body.id;
}

const storedVersions = async () =>
  (await col('form_versions')).find({}, { sort: { version: 1 } }).toArray();

describe('publicación', () => {
  it('publica las versiones 1 y 2 y la 1 queda idéntica byte a byte', async () => {
    const { orgId, token } = await setup();
    const id = await createWithFields(token);

    const first = await api('post', `/${id}/publish`, token);
    expect(first.status).toBe(201);
    expect(first.body).toEqual({ version: 1 });
    const raw = async () =>
      (await col('form_versions')).findOne({ version: 1 }, { raw: true }) as Promise<unknown>;
    const before = (await raw()) as Buffer;

    await api('put', `/${id}/draft`, token, { fields: [text('a'), text('b')] });
    expect((await api('post', `/${id}/publish`, token)).body).toEqual({ version: 2 });

    expect(Buffer.compare(before, (await raw()) as Buffer)).toBe(0);
    expect((await storedVersions())[0]?.orgId).toEqual(new ObjectId(orgId));
    expect((await api('get', `/${id}`, token)).body).toMatchObject({
      status: 'published',
      currentVersion: 2,
    });

    const page = await api('get', `/${id}/versions?limit=1`, token);
    expect(page.body.items.map((v) => v.version)).toEqual([2]);
    expect(page.body.items[0]).not.toHaveProperty('fields');
    const next = await api('get', `/${id}/versions?limit=1&cursor=${page.body.nextCursor}`, token);
    expect(next.body.items.map((v) => v.version)).toEqual([1]);

    const detail = await api('get', `/${id}/versions/1`, token);
    expect(detail.body.fields.map((f) => f.fieldKey)).toEqual(['a']);
    expect(detail.body.jsonSchema.properties).toEqual({ a: { type: 'string' } });
    expect(detail.body).not.toHaveProperty('orgId');
    for (const v of ['3', '0', 'x', '1.0']) {
      expect((await api('get', `/${id}/versions/${v}`, token)).status).toBe(404);
    }
  });

  it('sin campos → 400; archivado → 409', async () => {
    const { token } = await setup();
    const empty = await createWithFields(token, []);
    const res = await api('post', `/${empty}/publish`, token);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('NO_FIELDS');

    const id = await createWithFields(token);
    await api('post', `/${id}/archive`, token);
    const archived = await api('post', `/${id}/publish`, token);
    expect(archived.status).toBe(409);
    expect(archived.body.error.code).toBe('FORM_ARCHIVED');
    expect(await storedVersions()).toEqual([]);
  });

  it('anonymous con un campo sensible → 400 al publicar', async () => {
    const { token } = await setup();
    const id = await createWithFields(token, [text('a', { sensitive: true })]);
    // La API no permite llegar a esta combinación: se fuerza en la base.
    await (await col('forms')).updateOne({ _id: new ObjectId(id) }, { $set: { anonymous: true } });

    const res = await api('post', `/${id}/publish`, token);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('ANONYMOUS_SENSITIVE_FIELD');
    expect(await storedVersions()).toEqual([]);
  });

  it('PATCH anonymous con un campo sensible en alguna versión publicada → 400', async () => {
    const { token } = await setup();
    const id = await createWithFields(token, [text('a', { sensitive: true })]);
    await api('post', `/${id}/publish`, token);
    await api('put', `/${id}/draft`, token, { fields: [text('b')] });
    await api('post', `/${id}/publish`, token);

    const res = await api('patch', `/${id}`, token, { anonymous: true });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('ANONYMOUS_SENSITIVE_FIELD');
    expect((await api('get', `/${id}`, token)).body).toMatchObject({ anonymous: false });
  });

  it('versiona settings: editar el draft no cambia los de la v1', async () => {
    const { token } = await setup();
    const id = await createWithFields(token, []);
    const save = (consentText: string) =>
      api('put', `/${id}/draft`, token, { fields: [text('a')], settings: { consentText } });
    await save('Acepto v1');
    await api('post', `/${id}/publish`, token);
    await save('Acepto v2');

    const detail = await api('get', `/${id}/versions/1`, token);
    expect(detail.body.settings).toEqual({ consentText: 'Acepto v1' });
  });

  it('si el form se archiva mientras se publica → 409 y no queda la versión', async () => {
    const { token } = await setup();
    const id = await createWithFields(token);
    const forms = await col('forms');
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const original = Collection.prototype.insertOne;
    vi.spyOn(Collection.prototype, 'insertOne').mockImplementation(async function (
      this: Collection,
      ...args
    ) {
      const result = await original.apply(this, args);
      if (this.collectionName === 'form_versions') {
        await forms.updateOne({ _id: new ObjectId(id) }, { $set: { status: 'archived' } });
      }
      return result;
    });

    const res = await api('post', `/${id}/publish`, token);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('FORM_ARCHIVED');
    expect(await storedVersions()).toEqual([]);
  });

  it('número de versión ya ocupado por una carrera → 409 VERSION_CONFLICT', async () => {
    const { token } = await setup();
    const id = await createWithFields(token);
    // Otra org como dueña: la búsqueda de la última no la ve y el índice único sí.
    await (await col('form_versions')).insertOne({
      orgId: new ObjectId(),
      formId: new ObjectId(id),
      version: 1,
    });

    const res = await api('post', `/${id}/publish`, token);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('VERSION_CONFLICT');
    expect((await api('get', `/${id}`, token)).body.status).toBe('draft');
  });

  it('aislamiento entre orgs → 404 y el viewer no publica', async () => {
    const a = await setup();
    const b = await setup();
    const id = await createWithFields(a.token);
    await api('post', `/${id}/publish`, a.token);

    const attempts = [
      api('post', `/${id}/publish`, b.token),
      api('get', `/${id}/versions`, b.token),
      api('get', `/${id}/versions/1`, b.token),
    ];
    for (const res of await Promise.all(attempts)) expect(res.status).toBe(404);
    expect(await storedVersions()).toHaveLength(1);

    const viewer = await insertMember(a.orgId, 'viewer');
    expect((await api('post', `/${id}/publish`, viewer.token)).status).toBe(403);
    expect((await api('get', `/${id}/versions`, viewer.token)).status).toBe(200);
    expect((await api('get', `/${id}/versions/1`, viewer.token)).status).toBe(200);
  });
});

describe('buildJsonSchema', () => {
  it('enum, límites de scale y nps, formatos y nada obligatorio', () => {
    const field = { label: 'x', required: true, sensitive: false };
    const schema = buildJsonSchema([
      { ...field, fieldKey: 'canal', type: 'single_choice', options: ['web', 'local'] },
      { ...field, fieldKey: 'temas', type: 'multi_choice', options: ['a', 'b'] },
      { ...field, fieldKey: 'nota', type: 'scale', min: 1, max: 5 },
      { ...field, fieldKey: 'nps', type: 'nps' },
      { ...field, fieldKey: 'correo', type: 'email' },
      { ...field, fieldKey: 'edad', type: 'number', min: 0 },
      { ...field, fieldKey: 'fecha', type: 'date' },
      { ...field, fieldKey: 'ok', type: 'yes_no' },
    ]);
    expect(schema).toEqual({
      type: 'object',
      additionalProperties: false,
      properties: {
        canal: { type: 'string', enum: ['web', 'local'] },
        temas: { type: 'array', items: { type: 'string', enum: ['a', 'b'] }, uniqueItems: true },
        nota: { type: 'integer', minimum: 1, maximum: 5 },
        nps: { type: 'integer', minimum: 0, maximum: 10 },
        correo: { type: 'string', format: 'email' },
        edad: { type: 'number', minimum: 0 },
        fecha: { type: 'string', format: 'date' },
        ok: { type: 'boolean' },
      },
    });
  });
});
