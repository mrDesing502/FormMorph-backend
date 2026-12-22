import { createHash } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RateLimitOptions } from '../../src/shared/middlewares/rate-limit.js';

const hashed = (name: string, id: string): string =>
  `rl:${name}:${createHash('sha256').update(id).digest('base64url')}`;

const URL_FAKE = 'https://redis.example.test';

/** Recarga los módulos con Upstash configurado (`env` se lee una sola vez al importar). */
async function setup(...options: RateLimitOptions[]) {
  vi.resetModules();
  vi.stubEnv('UPSTASH_REDIS_REST_URL', URL_FAKE);
  vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'token-falso');
  const { rateLimit } = await import('../../src/shared/middlewares/rate-limit.js');
  const { errorHandler } = await import('../../src/shared/middlewares/error-handler.js');
  const { logger } = await import('../../src/shared/logger.js');
  const app = express();
  options.forEach((option, index) => {
    app.get(`/${index}`, rateLimit(option), (_req, res) => {
      res.sendStatus(204);
    });
  });
  app.use(errorHandler);
  return { app, logger };
}

/** Redis mínimo: INCR + PEXPIRE NX + PTTL sobre `/multi-exec`. */
function fakeUpstash(ttl = 4200) {
  const counts = new Map<string, number>();
  const fetchMock = vi.fn((_url: string, init: RequestInit) => {
    const [incr] = JSON.parse(init.body as string) as [string, string][];
    const key = incr?.[1] ?? '';
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    return Promise.resolve(Response.json([{ result: count }, { result: 1 }, { result: ttl }]));
  });
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, counts };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('rateLimit con Upstash', () => {
  it('cuenta en Redis y responde 429 con Retry-After', async () => {
    const { fetchMock } = fakeUpstash();
    const { app } = await setup({ name: 'a', windowMs: 60_000, max: 1, key: () => 'k' });

    expect((await request(app).get('/0')).status).toBe(204);
    const limited = await request(app).get('/0');
    expect(limited.status).toBe(429);
    expect(limited.body).toMatchObject({ error: { code: 'RATE_LIMITED' } });
    expect(limited.headers['retry-after']).toBe('5');

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`${URL_FAKE}/multi-exec`);
    expect(init.headers).toMatchObject({ Authorization: 'Bearer token-falso' });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(init.body as string)).toEqual([
      ['INCR', hashed('a', 'k')],
      ['PEXPIRE', hashed('a', 'k'), 60_000, 'NX'],
      ['PTTL', hashed('a', 'k')],
    ]);
  });

  it('nombres distintos no comparten contador', async () => {
    const { counts } = fakeUpstash();
    const options = { windowMs: 1000, max: 1, key: () => 'k' };
    const { app } = await setup({ ...options, name: 'a' }, { ...options, name: 'b' });

    expect((await request(app).get('/0')).status).toBe(204);
    expect((await request(app).get('/1')).status).toBe(204);
    expect([...counts.keys()]).toEqual([hashed('a', 'k'), hashed('b', 'k')]);
  });

  it.each([
    ['fetch lanza', () => Promise.reject(new TypeError(`fallo ${URL_FAKE}`))],
    ['respuesta no OK', () => Promise.resolve(new Response('no', { status: 500 }))],
    ['comando con error', () => Promise.resolve(Response.json([{ error: 'ERR' }]))],
  ])('usa el contador en memoria si %s', async (_caso, impl) => {
    vi.stubGlobal('fetch', vi.fn(impl));
    const { app, logger } = await setup({ name: 'a', windowMs: 60_000, max: 1 });
    const warn = vi.spyOn(logger, 'warn');

    expect((await request(app).get('/0')).status).toBe(204);
    expect((await request(app).get('/0')).status).toBe(429);
    expect(warn).toHaveBeenCalled();
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/redis\.example|token-falso/);
  });
});

describe('env en producción', () => {
  it('exige las dos variables de Upstash', async () => {
    vi.resetModules();
    vi.stubEnv('NODE_ENV', 'production');
    await expect(import('../../src/config/env.js')).rejects.toThrow(
      /UPSTASH_REDIS_REST_URL[\s\S]*UPSTASH_REDIS_REST_TOKEN|UPSTASH_REDIS_REST_TOKEN[\s\S]*UPSTASH_REDIS_REST_URL/,
    );
  });
});
