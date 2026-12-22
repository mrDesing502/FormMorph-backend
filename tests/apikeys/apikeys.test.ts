import { createHash } from 'node:crypto';
import express from 'express';
import { ObjectId } from 'mongodb';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { createApiKey, resolveApiKey } from '../../src/modules/apikeys/service.js';
import { signAccessToken } from '../../src/shared/auth/jwt.js';
import { ensureIndexes } from '../../src/shared/indexes.js';
import { requireApiKey, requireScope } from '../../src/shared/middlewares/api-key.js';
import { errorHandler } from '../../src/shared/middlewares/error-handler.js';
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
  key: string;
  prefix: string;
  items: { id: string; prefix: string; revokedAt: string | null }[];
  nextCursor: string | null;
  error: { code: string; message: string };
}

async function api(method: 'get' | 'post' | 'delete', path: string, token: string, body?: object) {
  const req = request(createApp())[method](`/v1${path}`).set('Authorization', `Bearer ${token}`);
  const res = await (body ? req.send(body) : req);
  return { status: res.status, body: res.body as ResBody, text: res.text };
}

const body = { name: 'Agente', scopes: ['forms:read', 'stats:read'] };

async function setupOwner() {
  const orgId = await insertOrg();
  const owner = await insertMember(orgId, 'owner', `owner-${orgId}@example.com`);
  return { orgId, ...owner };
}

async function createKey(token: string) {
  const res = await api('post', '/api-keys', token, body);
  expect(res.status).toBe(201);
  return res.body;
}

const stored = async (id: string) => (await col('api_keys')).findOne({ _id: new ObjectId(id) });

const platformToken = () =>
  signAccessToken({ sub: new ObjectId().toHexString(), kind: 'platform' });

const UNAUTHORIZED = { status: 401, code: 'UNAUTHORIZED', message: 'API key inválida' };

describe('API keys de organización', () => {
  it('crea una key fm_ y en la base solo queda el hash', async () => {
    const owner = await setupOwner();

    const created = await createKey(owner.token);

    expect(created.key).toMatch(/^fm_[A-Za-z0-9_-]{43}$/);
    expect(created.prefix).toBe(created.key.slice(0, 11));
    const doc = await stored(created.id);
    expect(doc).toMatchObject({
      kind: 'org',
      scopes: body.scopes,
      hash: createHash('sha256').update(created.key).digest('hex'),
      lastUsedAt: null,
      revokedAt: null,
    });
    expect(JSON.stringify(doc)).not.toContain(created.key);
  });

  it('la lista no expone hash ni key y pagina', async () => {
    const owner = await setupOwner();
    const first = await createKey(owner.token);
    const second = await createKey(owner.token);

    const page = await api('get', '/api-keys?limit=1', owner.token);
    expect(page.body.items).toMatchObject([{ id: second.id, prefix: second.prefix }]);
    const next = await api('get', `/api-keys?limit=1&cursor=${page.body.nextCursor}`, owner.token);
    expect(next.body.items).toMatchObject([{ id: first.id }]);
    expect(next.body.nextCursor).toBeNull();

    for (const text of [page.text, next.text]) {
      expect(text).not.toContain('"hash"');
      expect(text).not.toContain('"key"');
      expect(text).not.toContain(first.key);
      expect(text).not.toContain(second.key);
    }
  });

  it('resolveApiKey devuelve el contexto y actualiza lastUsedAt', async () => {
    const owner = await setupOwner();
    const { id, key } = await createKey(owner.token);

    await expect(resolveApiKey(key)).resolves.toEqual({
      kind: 'org',
      orgId: owner.orgId,
      scopes: body.scopes,
      apiKeyId: id,
      userId: owner.userId,
    });
    expect((await stored(id))?.lastUsedAt).toBeInstanceOf(Date);
  });

  it('formato inválido o key desconocida → mismo 401', async () => {
    for (const key of ['', 'fm_corta', `fm_${'a'.repeat(43)}`]) {
      await expect(resolveApiKey(key)).rejects.toMatchObject(UNAUTHORIZED);
    }
  });

  it('revocar es idempotente y la key revocada → 401', async () => {
    const owner = await setupOwner();
    const { id, key } = await createKey(owner.token);

    expect((await api('delete', `/api-keys/${id}`, owner.token)).status).toBe(204);
    expect((await api('delete', `/api-keys/${id}`, owner.token)).status).toBe(204);

    await expect(resolveApiKey(key)).rejects.toMatchObject(UNAUTHORIZED);
    expect(await (await col('audit_log')).countDocuments({ action: 'apikeys.revoke' })).toBe(1);
  });

  it('la org B no ve ni revoca las keys de la org A', async () => {
    const a = await setupOwner();
    const b = await setupOwner();
    const { id, key } = await createKey(a.token);

    expect((await api('get', '/api-keys', b.token)).body.items).toEqual([]);
    for (const target of [id, 'no-es-id']) {
      const res = await api('delete', `/api-keys/${target}`, b.token);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    }
    await expect(resolveApiKey(key)).resolves.toMatchObject({ orgId: a.orgId });
  });

  it('scopes inválidos, repetidos, de plataforma o campos extra → 400', async () => {
    const owner = await setupOwner();
    const bad = [
      { name: 'x', scopes: [] },
      { name: 'x', scopes: ['forms:delete'] },
      { name: 'x', scopes: ['platform:admin'] },
      { name: 'x', scopes: ['forms:read', 'platform:admin'] },
      { name: 'x', scopes: ['forms:read', 'forms:read'] },
      { name: '  ', scopes: ['forms:read'] },
      { name: 'x', scopes: ['forms:read'], orgId: owner.orgId },
    ];

    for (const input of bad) {
      const res = await api('post', '/api-keys', owner.token, input);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    expect(await (await col('api_keys')).countDocuments()).toBe(0);
  });

  it('editor y viewer → 403; un owner ya eliminado → 403', async () => {
    const owner = await setupOwner();
    for (const role of ['editor', 'viewer'] as const) {
      const member = await insertMember(owner.orgId, role);
      expect((await api('post', '/api-keys', member.token, body)).status).toBe(403);
      expect((await api('get', '/api-keys', member.token)).status).toBe(403);
    }
    await (await col('memberships')).deleteMany({});
    expect((await api('post', '/api-keys', owner.token, body)).status).toBe(403);
  });

  it('org suspendida → 401 sin tocar lastUsedAt', async () => {
    const owner = await setupOwner();
    const { id, key } = await createKey(owner.token);
    await (
      await col('orgs')
    ).updateOne({ _id: new ObjectId(owner.orgId) }, { $set: { status: 'suspended' } });

    await expect(resolveApiKey(key)).rejects.toMatchObject(UNAUTHORIZED);
    expect((await stored(id))?.lastUsedAt).toBeNull();
  });

  it('máximo 20 activas por org; las revocadas no cuentan', async () => {
    const owner = await setupOwner();
    const create = () =>
      createApiKey({
        kind: 'org',
        orgId: owner.orgId,
        name: 'k',
        scopes: ['forms:read'],
        createdBy: owner.userId,
      });
    const [first] = await Promise.all(Array.from({ length: 20 }, create));

    const full = await api('post', '/api-keys', owner.token, body);
    expect(full.status).toBe(403);
    expect(full.body.error.code).toBe('LIMIT_REACHED');

    await api('delete', `/api-keys/${first?.id}`, owner.token);
    await createKey(owner.token);
  });

  it('una API key no vale en las rutas REST con JWT', async () => {
    const owner = await setupOwner();
    const { key } = await createKey(owner.token);

    for (const path of ['/forms', '/api-keys', '/platform/api-keys']) {
      expect((await api('get', path, key)).status).toBe(401);
    }
  });

  it('el audit no contiene la key ni el hash', async () => {
    const owner = await setupOwner();
    const { id, key } = await createKey(owner.token);
    await api('delete', `/api-keys/${id}`, owner.token);

    const log = await (await col('audit_log')).find().toArray();
    expect(log).toMatchObject([
      { actorId: owner.userId, action: 'apikeys.create', resourceId: id },
      { actorId: owner.userId, action: 'apikeys.revoke', resourceId: id },
    ]);
    const text = JSON.stringify(log);
    expect(text).not.toContain(key);
    expect(text).not.toContain((await stored(id))?.hash as string);
  });
});

describe('API keys de plataforma', () => {
  it('crea, lista, resuelve y revoca; no se mezcla con las de org', async () => {
    const owner = await setupOwner();
    const orgKey = await createKey(owner.token);
    const token = await platformToken();

    const created = await api('post', '/platform/api-keys', token, {
      name: 'Ops',
      scopes: ['platform:admin'],
    });
    expect(created.status).toBe(201);
    const context = await resolveApiKey(created.body.key);
    expect(context).toMatchObject({ kind: 'platform', scopes: ['platform:admin'] });
    expect(context).not.toHaveProperty('orgId');

    const list = await api('get', '/platform/api-keys', token);
    expect(list.body.items).toMatchObject([{ id: created.body.id }]);
    expect(list.body.items).toHaveLength(1);
    expect((await api('delete', `/platform/api-keys/${orgKey.id}`, token)).status).toBe(404);

    expect((await api('delete', `/platform/api-keys/${created.body.id}`, token)).status).toBe(204);
    expect((await api('delete', `/platform/api-keys/${created.body.id}`, token)).status).toBe(204);
    await expect(resolveApiKey(created.body.key)).rejects.toMatchObject(UNAUTHORIZED);

    const log = await (await col('audit_log')).find({ actorKind: 'platform' }).toArray();
    expect(log.map((entry): unknown => entry.action)).toEqual(['apikeys.create', 'apikeys.revoke']);
    expect(JSON.stringify(log)).not.toContain(created.body.key);
  });

  it('un scope de organización → 400; un JWT de org → 401', async () => {
    const res = await api('post', '/platform/api-keys', await platformToken(), {
      name: 'Ops',
      scopes: ['forms:read'],
    });
    expect(res.status).toBe(400);
    const owner = await setupOwner();
    expect((await api('post', '/platform/api-keys', owner.token, body)).status).toBe(401);
  });
});

describe('requireApiKey y requireScope', () => {
  const app = express();
  app.get('/scope', requireApiKey(), (req, res) => {
    requireScope(req.ctx!, req.query.scope === 'write' ? 'forms:write' : 'forms:read');
    res.json(req.ctx);
  });
  app.use(errorHandler);

  it('rellena req.ctx, exige el scope y rechaza un JWT', async () => {
    const owner = await setupOwner();
    const { id, key } = await createKey(owner.token);
    const get = (query: string, token: string) =>
      request(app).get(`/scope${query}`).set('Authorization', `Bearer ${token}`);

    const ok = await get('', key).expect(200);
    expect(ok.body).toMatchObject({ orgId: owner.orgId, apiKeyId: id });
    const denied = await get('?scope=write', key).expect(403);
    expect((denied.body as ResBody).error.code).toBe('FORBIDDEN_SCOPE');
    await get('', owner.token).expect(401);
  });
});
