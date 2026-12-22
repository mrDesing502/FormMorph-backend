import { ObjectId } from 'mongodb';
import request from 'supertest';
import { inspect } from 'node:util';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { createInvite } from '../../src/modules/invites/service.js';
import { verifyAccessToken } from '../../src/shared/auth/jwt.js';
import type { Role } from '../../src/shared/context.js';
import { logger } from '../../src/shared/logger.js';
import { clearDb, startTestDb, stopTestDb } from '../helpers/db.js';
import { col, insertMember, insertOrg, PASSWORD } from '../helpers/members.js';

beforeAll(startTestDb);
afterAll(stopTestDb);
beforeEach(clearDb);
afterEach(() => vi.restoreAllMocks());

interface ResBody {
  userId: string;
  token: string;
  error: { code: string; details?: { orgIds: string[]; orgs: { id: string; name: string }[] } };
}

const EMAIL = 'ana@example.com';

async function invite(orgId: string, role: Role = 'owner'): Promise<string> {
  const { url } = await createInvite(orgId, role, 'admin');
  return url.split('/').at(-1) ?? '';
}

async function post(path: string, body: object, app = createApp()) {
  const res = await request(app).post(`/v1${path}`).send(body);
  return { status: res.status, body: res.body as ResBody };
}

const accept = (token: string, over: object = {}, app = createApp()) =>
  post(`/invites/${token}/accept`, { name: 'Ana', email: EMAIL, password: PASSWORD, ...over }, app);

const login = (over: object = {}, app = createApp()) =>
  post('/auth/login', { email: EMAIL, password: PASSWORD, ...over }, app);

async function view(token: string, app = createApp()) {
  const res = await request(app).get(`/v1/invites/${token}`);
  return { status: res.status, headers: res.headers, body: res.body as ResBody };
}

const rename = async (orgId: string, orgName: string) =>
  (await col('orgs')).updateOne({ _id: new ObjectId(orgId) }, { $set: { orgName } });

const count = async (name: string) => (await col(name)).countDocuments();

describe('POST /v1/invites/:token/accept', () => {
  it('crea usuario y membresía, marca la invitación y audita solo ids', async () => {
    const orgId = await insertOrg();
    const token = await invite(orgId, 'editor');

    const res = await accept(token, { email: ' ANA@example.com' });

    expect(res.status).toBe(201);
    const { userId } = res.body;
    const user = await (await col('users')).findOne({ _id: new ObjectId(userId) });
    expect(user).toMatchObject({ name: 'Ana', email: EMAIL });
    expect(user?.passwordHash).toMatch(/^scrypt\$/);
    expect(await (await col('memberships')).findOne()).toMatchObject({
      orgId: new ObjectId(orgId),
      userId: new ObjectId(userId),
      role: 'editor',
    });
    expect((await (await col('invites')).findOne())?.usedAt).toBeInstanceOf(Date);
    const log = await (await col('audit_log')).find().toArray();
    expect(log).toMatchObject([
      { actorId: userId, action: 'invite.accept', resourceType: 'user', resourceId: userId },
    ]);
    expect(JSON.stringify(log)).not.toContain(EMAIL);
  });

  it('token usado o inexistente → 410 INVITE_INVALID', async () => {
    const token = await invite(await insertOrg());
    await accept(token);

    for (const value of [token, 'no-existe']) {
      const res = await accept(value, { email: 'otra@example.com' });
      expect(res.status).toBe(410);
      expect(res.body.error.code).toBe('INVITE_INVALID');
    }
    expect(await count('users')).toBe(1);
  });

  it('token vencido → 410 INVITE_EXPIRED', async () => {
    const token = await invite(await insertOrg());
    await (await col('invites')).updateOne({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });

    const res = await accept(token);

    expect(res.status).toBe(410);
    expect(res.body.error.code).toBe('INVITE_EXPIRED');
    expect(await count('users')).toBe(0);
  });

  it('dos aceptaciones concurrentes: solo una pasa', async () => {
    const token = await invite(await insertOrg());
    const app = createApp();

    const results = await Promise.all([
      accept(token, {}, app),
      accept(token, { email: 'otra@example.com' }, app),
    ]);

    expect(results.map((res) => res.status).sort()).toEqual([201, 410]);
    expect(await count('users')).toBe(1);
    expect(await count('memberships')).toBe(1);
  });

  it('valida el body y no consume la invitación', async () => {
    const token = await invite(await insertOrg());

    for (const over of [{ password: 'corta' }, { email: 'no' }, { name: '' }]) {
      expect((await accept(token, over)).status).toBe(400);
    }
    expect((await accept(token)).status).toBe(201);
  });

  it('en una org suspendida → 403 y no consume la invitación', async () => {
    const token = await invite(await insertOrg('suspended'));

    const res = await accept(token);

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ORG_SUSPENDED');
    expect((await (await col('invites')).findOne())?.usedAt).toBeNull();
  });

  it('un email ya registrado exige su contraseña y no se duplica', async () => {
    const first = await insertOrg();
    await insertMember(first, 'editor', EMAIL);

    const wrong = await accept(await invite(await insertOrg()), { password: 'otra-clave-distinta' });
    expect(wrong.status).toBe(401);
    const same = await accept(await invite(first));
    expect(same.status).toBe(409);
    expect(same.body.error.code).toBe('ALREADY_MEMBER');
    expect((await accept(await invite(await insertOrg()))).status).toBe(201);

    expect(await count('users')).toBe(1);
    expect(await count('memberships')).toBe(2);
  });
});

describe('POST /v1/auth/login', () => {
  it('devuelve un token de organización con orgId y rol', async () => {
    const orgId = await insertOrg();
    const { userId } = await insertMember(orgId, 'editor', EMAIL);

    const res = await login({ email: ' Ana@example.com ' });

    expect(res.status).toBe(200);
    expect(await verifyAccessToken(res.body.token)).toMatchObject({
      sub: userId,
      kind: 'org',
      orgId,
      role: 'editor',
    });
  });

  it('contraseña mala, email desconocido u org ajena → 401 INVALID_CREDENTIALS', async () => {
    await insertMember(await insertOrg(), 'owner', EMAIL);

    for (const over of [
      { password: 'incorrecta' },
      { email: 'nadie@example.com' },
      { orgId: await insertOrg() },
    ]) {
      const res = await login(over);
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
    }
  });

  it('org suspendida → 403 ORG_SUSPENDED; otra no activa → 403 ORG_NOT_ACTIVE', async () => {
    for (const [status, code] of [
      ['suspended', 'ORG_SUSPENDED'],
      ['pending', 'ORG_NOT_ACTIVE'],
    ]) {
      await clearDb();
      await insertMember(await insertOrg(status), 'owner', EMAIL);
      const res = await login();
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(code);
    }
  });

  it('con varias organizaciones pide orgId', async () => {
    const first = await insertOrg();
    await insertMember(first, 'owner', EMAIL);
    const second = await insertOrg();
    await accept(await invite(second, 'viewer'));

    const res = await login();
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('ORG_REQUIRED');
    expect(res.body.error.details?.orgIds.sort()).toEqual([first, second].sort());

    const chosen = await login({ orgId: second });
    expect(await verifyAccessToken(chosen.body.token)).toMatchObject({
      orgId: second,
      role: 'viewer',
    });
  });

  it('ORG_REQUIRED empareja cada id con su nombre, en el orden de orgIds', async () => {
    const first = await insertOrg();
    await insertMember(first, 'owner', EMAIL);
    const second = await insertOrg('suspended');
    await rename(second, 'Sur');
    await (await col('memberships')).insertOne({
      orgId: new ObjectId(second),
      userId: (await (await col('users')).findOne())?._id,
      role: 'viewer',
      createdAt: new Date(),
    });

    const { orgIds, orgs = [] } = (await login()).body.error.details ?? {};

    expect(orgs.map((org) => org.id)).toEqual(orgIds);
    expect(orgs).toEqual(
      expect.arrayContaining([
        { id: first, name: 'Norte' },
        { id: second, name: 'Sur' },
      ]),
    );
    expect(orgs).toHaveLength(2);
  });

  it('con varias organizaciones y contraseña mala no revela nombres', async () => {
    const first = await insertOrg();
    await insertMember(first, 'owner', EMAIL);
    await accept(await invite(await insertOrg(), 'viewer'));

    for (const over of [{ password: 'incorrecta' }, { email: 'nadie@example.com' }]) {
      const res = await login(over);
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
      expect(res.body.error).not.toHaveProperty('details');
      expect(JSON.stringify(res.body)).not.toContain('Norte');
    }
  });

  it('el 6.º intento en un minuto responde 429', async () => {
    const app = createApp();
    for (let i = 0; i < 5; i += 1) expect((await login({}, app)).status).toBe(401);
    expect((await login({}, app)).status).toBe(429);
  });
});

describe('GET /v1/invites/:token', () => {
  it('muestra solo orgName, role y expiresAt, sin consumir la invitación', async () => {
    const token = await invite(await insertOrg(), 'editor');
    const before = await (await col('invites')).findOne();

    const res = await view(token);

    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual({
      orgName: 'Norte',
      role: 'editor',
      expiresAt: (before?.expiresAt as Date).toISOString(),
    });
    expect(await (await col('invites')).findOne()).toEqual(before);
    expect(await count('audit_log')).toBe(0);
    expect((await accept(token)).status).toBe(201);
  });

  it('usada o inexistente → 410 INVITE_INVALID', async () => {
    const token = await invite(await insertOrg());
    await accept(token);

    for (const value of [token, 'no-existe']) {
      const res = await view(value);
      expect(res.status).toBe(410);
      expect(res.body.error.code).toBe('INVITE_INVALID');
      expect(JSON.stringify(res.body)).not.toContain(value);
    }
  });

  it('vencida → 410 INVITE_EXPIRED', async () => {
    const token = await invite(await insertOrg());
    await (await col('invites')).updateOne({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });

    const res = await view(token);

    expect(res.status).toBe(410);
    expect(res.body.error.code).toBe('INVITE_EXPIRED');
    expect(JSON.stringify(res.body)).not.toContain(token);
  });

  it('org suspendida → 403 ORG_SUSPENDED; no activa → 403 ORG_NOT_ACTIVE', async () => {
    for (const [status, code] of [
      ['suspended', 'ORG_SUSPENDED'],
      ['pending', 'ORG_NOT_ACTIVE'],
    ]) {
      const token = await invite(await insertOrg(status));
      const res = await view(token);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(code);
      expect(JSON.stringify(res.body)).not.toContain('Norte');
      expect(JSON.stringify(res.body)).not.toContain(token);
    }
  });

  it('la petición 21 responde 429 sin gastar el límite de aceptar', async () => {
    const app = createApp();
    const token = await invite(await insertOrg());
    for (let i = 0; i < 20; i += 1) expect((await view(token, app)).status).toBe(200);

    const res = await view(token, app);

    expect(res.status).toBe(429);
    expect(JSON.stringify(res.body)).not.toContain(token);
    expect((await accept(token, {}, app)).status).toBe(201);
  });

  it('una URL mal codificada no filtra el token a logs ni al cuerpo', async () => {
    const error = vi.spyOn(logger, 'error');
    const token = await invite(await insertOrg());

    for (const res of [await view(`${token}%`), await accept(`${token}%`)]) {
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).not.toContain(token);
    }
    expect(inspect(error.mock.calls, { depth: 5 })).not.toContain(token);
  });
});
