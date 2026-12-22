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
  url: string;
  items: { userId: string; role: string }[];
  nextCursor: string | null;
  error: { code: string };
}

async function api(method: 'get' | 'post' | 'delete', path: string, token: string, body?: object) {
  const agent = request(createApp());
  const req = agent[method](`/v1/members${path}`).set('Authorization', `Bearer ${token}`);
  const res = await (body ? req.send(body) : req);
  return { status: res.status, body: res.body as ResBody, text: res.text };
}

const count = async (name: string) => (await col(name)).countDocuments();

describe('POST /v1/members/invites', () => {
  it('el owner invita y queda auditado sin token', async () => {
    const owner = await insertMember(await insertOrg(), 'owner');

    const res = await api('post', '/invites', owner.token, { role: 'editor' });

    expect(res.status).toBe(201);
    expect(Object.keys(res.body).sort()).toEqual(['expiresAt', 'url']);
    const invite = await (await col('invites')).findOne();
    expect(invite).toMatchObject({ role: 'editor', createdBy: owner.userId });
    const log = await (await col('audit_log')).find().toArray();
    expect(log).toMatchObject([
      { actorId: owner.userId, action: 'invite.create', resourceId: invite?._id.toHexString() },
    ]);
    expect(JSON.stringify(log)).not.toContain(res.body.url.split('/').at(-1));
  });

  it('editor y viewer no pueden invitar; no se invita a otro owner', async () => {
    const orgId = await insertOrg();
    for (const role of ['editor', 'viewer'] as const) {
      const member = await insertMember(orgId, role);
      expect((await api('post', '/invites', member.token, { role: 'viewer' })).status).toBe(403);
    }
    const owner = await insertMember(orgId, 'owner');
    expect((await api('post', '/invites', owner.token, { role: 'owner' })).status).toBe(400);
    expect(await count('invites')).toBe(0);
  });

  it('un owner ya eliminado no puede actuar con su token vigente', async () => {
    const owner = await insertMember(await insertOrg(), 'owner');
    await (await col('memberships')).deleteMany({});

    expect((await api('post', '/invites', owner.token, { role: 'editor' })).status).toBe(403);
    expect(await count('invites')).toBe(0);
  });
});

describe('GET /v1/members', () => {
  it('lista solo la propia org, paginado y sin hashes', async () => {
    const orgId = await insertOrg();
    const owner = await insertMember(orgId, 'owner');
    const viewer = await insertMember(orgId, 'viewer');
    await insertMember(await insertOrg(), 'editor');

    const res = await api('get', '', viewer.token);

    expect(res.status).toBe(200);
    expect(res.body.items.map((item) => item.userId)).toEqual([viewer.userId, owner.userId]);
    expect(res.body.nextCursor).toBeNull();
    expect(res.text).not.toContain('scrypt');
    expect(res.text).not.toContain('passwordHash');

    const first = await api('get', '?limit=1', viewer.token);
    const next = await api('get', `?limit=1&cursor=${first.body.nextCursor}`, viewer.token);
    expect(next.body.items.map((item) => item.userId)).toEqual([owner.userId]);
  });

  it('sin token → 401', async () => {
    expect((await request(createApp()).get('/v1/members')).status).toBe(401);
  });
});

describe('DELETE /v1/members/:userId', () => {
  it('el owner borra a un miembro y se audita', async () => {
    const orgId = await insertOrg();
    const owner = await insertMember(orgId, 'owner');
    const editor = await insertMember(orgId, 'editor');

    expect((await api('delete', `/${editor.userId}`, owner.token)).status).toBe(204);
    expect(await count('memberships')).toBe(1);
    expect(await (await col('audit_log')).findOne()).toMatchObject({
      actorId: owner.userId,
      action: 'member.remove',
      resourceId: editor.userId,
    });
  });

  it('un editor no puede borrar', async () => {
    const orgId = await insertOrg();
    const owner = await insertMember(orgId, 'owner');
    const editor = await insertMember(orgId, 'editor');

    expect((await api('delete', `/${owner.userId}`, editor.token)).status).toBe(403);
    expect(await count('memberships')).toBe(2);
  });

  it('nunca al último owner → 409 LAST_OWNER', async () => {
    const owner = await insertMember(await insertOrg(), 'owner');

    const res = await api('delete', `/${owner.userId}`, owner.token);

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('LAST_OWNER');
    expect(await count('memberships')).toBe(1);
  });

  it('miembro de otra org, inexistente o id inválido → 404', async () => {
    const owner = await insertMember(await insertOrg(), 'owner');
    const other = await insertMember(await insertOrg(), 'editor');

    for (const id of [other.userId, new ObjectId().toHexString(), 'no-es-un-id']) {
      expect((await api('delete', `/${id}`, owner.token)).status).toBe(404);
    }
    expect(await count('memberships')).toBe(2);
    expect(await count('audit_log')).toBe(0);
  });
});
