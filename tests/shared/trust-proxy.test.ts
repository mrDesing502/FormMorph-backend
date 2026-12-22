import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';

describe('trust proxy', () => {
  it('el rate limit distingue clientes por X-Forwarded-For', async () => {
    const app = createApp();
    // Body inválido: el límite cuenta igual y no se toca la base.
    const post = (ip: string) =>
      request(app).post('/v1/org-requests').set('X-Forwarded-For', ip).send({});

    for (let i = 0; i < 5; i += 1) expect((await post('203.0.113.1')).status).toBe(400);
    expect((await post('203.0.113.1')).status).toBe(429);
    expect((await post('203.0.113.2')).status).toBe(400);
  });

  it('solo confía en un salto: cambiar lo que antepone el cliente no evade el límite', async () => {
    const app = createApp();
    const post = (spoofed: string) =>
      request(app)
        .post('/v1/org-requests')
        .set('X-Forwarded-For', `${spoofed}, 203.0.113.9`)
        .send({});

    for (let i = 0; i < 5; i += 1) await post(`198.51.100.${i}`);
    expect((await post('198.51.100.99')).status).toBe(429);
  });
});
