import express from 'express';
import { SignJWT } from 'jose';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { signAccessToken, verifyAccessToken } from '../../src/shared/auth/jwt.js';
import { hashPassword, verifyPassword } from '../../src/shared/crypto/password.js';
import { requireAuth, requireRole } from '../../src/shared/middlewares/auth.js';
import { errorHandler } from '../../src/shared/middlewares/error-handler.js';

const orgToken = (role: 'owner' | 'editor' | 'viewer' = 'editor') =>
  signAccessToken({ sub: 'user-1', kind: 'org', orgId: 'org-1', role });
const platformToken = () => signAccessToken({ sub: 'admin-1', kind: 'platform' });

function testApp() {
  const app = express();
  app.get('/org', requireAuth('org'), (req, res) => {
    res.json(req.ctx);
  });
  app.get('/editor', requireAuth('org'), requireRole('owner', 'editor'), (_req, res) => {
    res.json({ ok: true });
  });
  app.get('/platform', requireAuth('platform'), (req, res) => {
    res.json(req.ctx);
  });
  app.use(errorHandler);
  return app;
}

const get = (path: string, token: string) =>
  request(testApp()).get(path).set('authorization', `Bearer ${token}`);

afterEach(() => {
  vi.useRealTimers();
});

describe('contraseñas', () => {
  it('verifica la correcta y rechaza la incorrecta', async () => {
    const hash = await hashPassword('correcta');

    expect(hash).toMatch(/^scrypt\$\d+\$\d+\$\d+\$[\w-]{22}\$[\w-]{43}$/);
    await expect(verifyPassword('correcta', hash)).resolves.toBe(true);
    await expect(verifyPassword('incorrecta', hash)).resolves.toBe(false);
  });

  it('usa un salt distinto en cada hash', async () => {
    expect(await hashPassword('igual')).not.toBe(await hashPassword('igual'));
  });

  it('un hash mal formado devuelve false', async () => {
    const hash = await hashPassword('x');
    const [, , , , salt, key] = hash.split('$');
    const malformed = [
      '',
      'texto',
      'scrypt$32768$8$3$$',
      `scrypt$32768$8$3$${salt}$AAAA`,
      `scrypt$3$8$3$${salt}$${key}`,
      `scrypt$1048576$8$3$${salt}$${key}`,
    ];

    for (const bad of malformed) {
      await expect(verifyPassword('x', bad)).resolves.toBe(false);
    }
  });
});

describe('requireAuth', () => {
  it('rellena req.ctx con un token de organización', async () => {
    const res = await get('/org', await orgToken());

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ userId: 'user-1', kind: 'org', orgId: 'org-1', role: 'editor' });
  });

  it('rellena req.ctx con un token de plataforma', async () => {
    const res = await get('/platform', await platformToken());

    expect(res.body).toEqual({ userId: 'admin-1', kind: 'platform' });
  });

  it('sin header responde 401', async () => {
    const res = await request(testApp()).get('/org');

    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ error: { code: 'UNAUTHORIZED' } });
  });

  it('un token vencido responde 401', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const token = await orgToken();
    vi.setSystemTime(Date.now() + 16 * 60 * 1000);

    expect((await get('/org', token)).status).toBe(401);
  });

  it('un token de plataforma en una ruta de organización responde 401, y viceversa', async () => {
    expect((await get('/org', await platformToken())).status).toBe(401);
    expect((await get('/platform', await orgToken())).status).toBe(401);
  });

  it('rechaza un token firmado con otra clave o sin orgId', async () => {
    const sign = (secret: string) =>
      new SignJWT({ kind: 'org', role: 'owner' })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject('user-1')
        .setExpirationTime('5m')
        .sign(new TextEncoder().encode(secret));

    const otherKey = await sign('otra-clave-de-al-menos-32-caracteres!!');
    const noOrg = await sign(process.env.JWT_SECRET ?? '');

    await expect(verifyAccessToken(otherKey)).rejects.toMatchObject({ status: 401 });
    await expect(verifyAccessToken(noOrg)).rejects.toMatchObject({ status: 401 });
  });
});

describe('requireRole', () => {
  it('un viewer en una ruta de editor responde 403', async () => {
    const res = await get('/editor', await orgToken('viewer'));

    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ error: { code: 'FORBIDDEN' } });
  });

  it('un editor pasa', async () => {
    expect((await get('/editor', await orgToken('editor'))).status).toBe(200);
  });
});
