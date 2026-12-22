import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { startTestDb, stopTestDb } from '../helpers/db.js';

const ALLOWED = 'http://localhost:5173';
const OTHER = 'https://otro.example.com';
const ALLOW_ORIGIN = 'access-control-allow-origin';

beforeAll(startTestDb);
afterAll(stopTestDb);

describe('CORS', () => {
  it('/v1/public abierto a cualquier origin, sin credenciales', async () => {
    for (const origin of [OTHER, ALLOWED]) {
      const res = await request(createApp()).get('/v1/public/forms/no-existe').set('origin', origin);

      expect(res.headers[ALLOW_ORIGIN]).toBe('*');
      expect(res.headers).not.toHaveProperty('access-control-allow-credentials');
    }
  });

  it.each(['/v1/forms', '/mcp'])('%s solo refleja los origins permitidos', async (path) => {
    const app = createApp();
    const allowed = await request(app).get(path).set('origin', ALLOWED);
    const denied = await request(app).get(path).set('origin', OTHER);

    expect(allowed.headers[ALLOW_ORIGIN]).toBe(ALLOWED);
    expect(denied.headers).not.toHaveProperty(ALLOW_ORIGIN);
  });

  it.each([
    ['/v1/public/forms/x/responses', OTHER, '*'],
    ['/v1/forms', ALLOWED, ALLOWED],
    ['/mcp', ALLOWED, ALLOWED],
    ['/v1/forms', OTHER, undefined],
    ['/mcp', OTHER, undefined],
  ])('preflight %s desde %s', async (path, origin, expected) => {
    const res = await request(createApp())
      .options(path)
      .set('origin', origin)
      .set('access-control-request-method', 'POST')
      .set('access-control-request-headers', 'authorization,content-type');

    expect(res.status).toBe(204);
    expect(res.headers[ALLOW_ORIGIN]).toBe(expected);
  });

  it.each([
    ['/v1/forms', ALLOWED, 'Retry-After,Content-Disposition'],
    ['/v1/public/forms/no-existe', OTHER, 'Retry-After'],
  ])('%s deja leer al navegador las cabeceras que usa la web', async (path, origin, expected) => {
    const res = await request(createApp()).get(path).set('origin', origin);

    expect(res.headers['access-control-expose-headers']).toBe(expected);
  });

  it.each(['/health', '/api/cron/purge'])('%s sin CORS', async (path) => {
    const res = await request(createApp()).get(path).set('origin', ALLOWED);

    expect(res.headers).not.toHaveProperty(ALLOW_ORIGIN);
  });
});

describe('cabeceras y body', () => {
  it('helmet activo', async () => {
    const res = await request(createApp()).get('/health');

    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers).toHaveProperty('strict-transport-security');
    expect(res.headers).not.toHaveProperty('x-powered-by');
  });

  it('body de más de 100 kB responde 413', async () => {
    const res = await request(createApp())
      .post('/v1/auth/login')
      .set('origin', ALLOWED)
      .send({ email: 'a@example.com', password: 'x'.repeat(101 * 1024) });

    expect(res.status).toBe(413);
    expect(res.body).toMatchObject({ error: { code: 'PAYLOAD_TOO_LARGE' } });
    expect(res.headers[ALLOW_ORIGIN]).toBe(ALLOWED);
  });

  it('JSON mal formado responde 400 INVALID_BODY', async () => {
    const res = await request(createApp())
      .post('/v1/auth/login')
      .set('content-type', 'application/json')
      .send('{"email":');

    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ error: { code: 'INVALID_BODY' } });
  });
});

describe('rate limit de contraseñas', () => {
  const body = { email: 'nadie@example.com', password: 'una-contraseña-larga', name: 'Nadie' };

  it.each(['/v1/auth/login', '/v1/platform/auth/login', '/v1/invites/token-falso/accept'])(
    'el 6.º intento en un minuto a %s responde 429',
    async (path) => {
      const app = createApp();
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const res = await request(app).post(path).send(body);
        expect(res.status).not.toBe(429);
      }
      const res = await request(app).post(path).send(body);

      expect(res.status).toBe(429);
      expect(res.body).toMatchObject({ error: { code: 'RATE_LIMITED' } });
    },
  );

  it.each(['/v1/auth/login', '/v1/platform/auth/login', '/v1/invites/token-falso/accept'])(
    'rotando el email, el intento 21 desde la misma IP a %s responde 429',
    async (path) => {
      const app = createApp();
      const send = (attempt: number) =>
        request(app)
          .post(path)
          .send({ ...body, email: `nadie${attempt}@example.com` });
      for (let attempt = 0; attempt < 20; attempt += 1) {
        expect((await send(attempt)).status).not.toBe(429);
      }
      const res = await send(20);

      expect(res.status).toBe(429);
      expect(res.body).toMatchObject({ error: { code: 'RATE_LIMITED' } });
    },
    // 20 intentos con scrypt (32 MiB cada uno) superan los 5 s por defecto en máquinas cargadas.
    30_000,
  );
});
