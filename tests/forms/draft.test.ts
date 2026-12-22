import { ObjectId } from 'mongodb';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { clearDb, startTestDb, stopTestDb } from '../helpers/db.js';
import { col, insertMember, insertOrg } from '../helpers/members.js';

beforeAll(startTestDb);
afterAll(stopTestDb);
beforeEach(clearDb);

interface ResBody {
  id: string;
  slug: string;
  status: string;
  title: string;
  anonymous: boolean;
  draft: { fields: { fieldKey: string; required: boolean }[] };
  items: { id: string }[];
  nextCursor: string | null;
  error: { code: string };
}

type Method = 'get' | 'post' | 'put' | 'patch';

async function api(method: Method, path: string, token: string, body?: object) {
  const agent = request(createApp());
  const req = agent[method](`/v1/forms${path}`).set('Authorization', `Bearer ${token}`);
  const res = await (body ? req.send(body) : req);
  return { status: res.status, body: res.body as ResBody };
}

async function setup(maxForms = 20, role: 'owner' | 'editor' = 'editor') {
  const orgId = await insertOrg();
  await (await col('orgs')).updateOne(
    { _id: new ObjectId(orgId) },
    { $set: { limits: { maxForms, maxResponsesPerMonth: 100 } } },
  );
  const member = await insertMember(orgId, role, `${orgId}@example.com`);
  return { orgId, token: member.token };
}

const create = (token: string, body: object = { title: 'Encuesta' }) =>
  api('post', '', token, body);

const text = (fieldKey: string, extra: object = {}) => ({
  fieldKey,
  type: 'short_text',
  label: fieldKey,
  ...extra,
});

const answered = (fieldKey: string) => ({ fieldKey, op: 'answered' });

describe('borradores', () => {
  it('crea, guarda el borrador y devuelve el detalle', async () => {
    const { token } = await setup();
    const created = await create(token);
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ status: 'draft', anonymous: false });
    expect(created.body.slug).toMatch(/^[0-9A-Za-z]{10}$/);
    expect(created.body).not.toHaveProperty('orgId');

    const fields = [
      { fieldKey: 'canal', type: 'single_choice', label: 'Canal', options: ['web', 'local'] },
      { fieldKey: 'nota', type: 'scale', label: 'Nota', min: 1, max: 5 },
      text('motivo', {
        visibleIf: { all: [{ fieldKey: 'nota', op: 'lt', value: 3 }, answered('canal')] },
      }),
    ];
    const saved = await api('put', `/${created.body.id}/draft`, token, { fields, settings: {} });
    expect(saved.status).toBe(200);
    const detail = await api('get', `/${created.body.id}`, token);
    expect(detail.body.draft.fields.map((f) => f.fieldKey)).toEqual(['canal', 'nota', 'motivo']);
    expect(detail.body.draft.fields[0]?.required).toBe(false);
  });

  it('pagina el listado', async () => {
    const { token } = await setup();
    const first = await create(token);
    const second = await create(token);

    const page = await api('get', '?limit=1', token);
    expect(page.body.items.map((i) => i.id)).toEqual([second.body.id]);
    expect(page.body.items[0]).not.toHaveProperty('draft');
    const next = await api('get', `?limit=1&cursor=${page.body.nextCursor}`, token);
    expect(next.body.items.map((i) => i.id)).toEqual([first.body.id]);
    expect(next.body.nextCursor).toBeNull();
  });

  it('fieldKey duplicado → 400', async () => {
    const { token } = await setup();
    const { body } = await create(token);
    const res = await api('put', `/${body.id}/draft`, token, { fields: [text('a'), text('a')] });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('DUPLICATE_FIELD_KEY');
  });

  it('condición a un campo inexistente, posterior o propio → 400', async () => {
    const { token } = await setup();
    const { body } = await create(token);
    const cases = [
      [text('a', { visibleIf: answered('nada') })],
      [text('a', { requiredIf: answered('b') }), text('b')],
      [text('a', { visibleIf: answered('a') })],
      [text('a'), text('b', { visibleIf: { any: [answered('a'), answered('c')] } })],
    ];
    for (const fields of cases) {
      const res = await api('put', `/${body.id}/draft`, token, { fields });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_CONDITION');
    }
  });

  it('rechaza definiciones inválidas y operadores de Mongo → 400', async () => {
    const { token } = await setup();
    const { body } = await create(token);
    let deep: object = answered('a');
    for (let i = 0; i < 500; i++) deep = { all: [deep] };
    const invalid = [
      text('A'),
      { fieldKey: 'b', type: 'single_choice', label: 'B' },
      { fieldKey: 'b', type: 'multi_choice', label: 'B', options: ['x', 'x'] },
      { fieldKey: 'b', type: 'scale', label: 'B', min: 5, max: 5 },
      { fieldKey: 'b', type: 'nps', label: 'B', max: 5 },
      text('b', { visibleIf: { $where: '1' } }),
      text('b', { visibleIf: { fieldKey: 'a.b', op: 'answered' } }),
      text('b', { visibleIf: { fieldKey: 'a', op: 'eq', value: { $ne: 1 } } }),
      text('b', { visibleIf: deep }),
    ];
    for (const field of invalid) {
      const res = await api('put', `/${body.id}/draft`, token, { fields: [text('a'), field] });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('anonymous con un campo sensible → 400, por draft o por PATCH', async () => {
    const { token } = await setup();
    const fields = [text('correo', { sensitive: true })];

    const anonymous = await create(token, { title: 'A', anonymous: true });
    const put = await api('put', `/${anonymous.body.id}/draft`, token, { fields });
    expect(put.status).toBe(400);
    expect(put.body.error.code).toBe('ANONYMOUS_SENSITIVE_FIELD');

    const named = await create(token);
    await api('put', `/${named.body.id}/draft`, token, { fields });
    const patch = await api('patch', `/${named.body.id}`, token, { anonymous: true });
    expect(patch.status).toBe(400);
    expect(patch.body.error.code).toBe('ANONYMOUS_SENSITIVE_FIELD');
    expect((await api('get', `/${named.body.id}`, token)).body.anonymous).toBe(false);
  });

  it('pasar maxForms → 403 LIMIT_REACHED; archivar libera un cupo', async () => {
    const { token } = await setup(1);
    const first = await create(token);
    const second = await create(token);
    expect(second.status).toBe(403);
    expect(second.body.error.code).toBe('LIMIT_REACHED');

    const archived = await api('post', `/${first.body.id}/archive`, token);
    expect(archived.body.status).toBe('archived');
    expect((await create(token)).status).toBe(201);

    const edit = await api('patch', `/${first.body.id}`, token, { title: 'Otro' });
    expect(edit.status).toBe(409);
    expect(edit.body.error.code).toBe('FORM_ARCHIVED');
  });

  it('un form de otra org → 404 y no cambia', async () => {
    const a = await setup();
    const b = await setup(20, 'owner');
    const { body } = await create(a.token);

    const attempts = [
      api('get', `/${body.id}`, b.token),
      api('put', `/${body.id}/draft`, b.token, { fields: [] }),
      api('patch', `/${body.id}`, b.token, { title: 'Robado' }),
      api('post', `/${body.id}/archive`, b.token),
      api('get', '/no-es-un-id', b.token),
    ];
    for (const res of await Promise.all(attempts)) expect(res.status).toBe(404);
    expect((await api('get', '', b.token)).body.items).toEqual([]);
    expect((await api('get', `/${body.id}`, a.token)).body).toMatchObject({
      title: 'Encuesta',
      status: 'draft',
    });
  });

  it('viewer lee pero no edita', async () => {
    const { orgId, token } = await setup();
    const { body } = await create(token);
    const viewer = await insertMember(orgId, 'viewer');

    expect((await api('get', '', viewer.token)).status).toBe(200);
    expect((await api('get', `/${body.id}`, viewer.token)).status).toBe(200);
    const writes = [
      create(viewer.token),
      api('put', `/${body.id}/draft`, viewer.token, { fields: [] }),
      api('patch', `/${body.id}`, viewer.token, { title: 'X' }),
      api('post', `/${body.id}/archive`, viewer.token),
    ];
    for (const res of await Promise.all(writes)) expect(res.status).toBe(403);
  });
});
