import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../../src/shared/middlewares/error-handler.js';
import { rateLimit } from '../../src/shared/middlewares/rate-limit.js';

afterEach(() => vi.useRealTimers());

describe('rateLimit', () => {
  it('cuenta por clave y se reinicia al terminar la ventana', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const app = express();
    const limiter = rateLimit({ name: 'test', windowMs: 1000, max: 1, key: (req) => req.get('x-k') ?? '' });
    app.get('/', limiter, (_req, res) => {
      res.sendStatus(204);
    });
    app.use(errorHandler);
    const get = (k: string) => request(app).get('/').set('x-k', k);

    expect((await get('a')).status).toBe(204);
    expect((await get('a')).status).toBe(429);
    expect((await get('b')).status).toBe(204);

    vi.advanceTimersByTime(1000);
    expect((await get('a')).status).toBe(204);
  });
});
