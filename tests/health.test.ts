import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { AppError } from '../src/shared/errors.js';
import { errorHandler } from '../src/shared/middlewares/error-handler.js';
import { startTestDb, stopTestDb } from './helpers/db.js';

beforeAll(startTestDb);
afterAll(stopTestDb);

describe('GET /health', () => {
  it('responde 200 con la base arriba', async () => {
    const res = await request(createApp()).get('/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', db: 'up' });
  });
});

describe('errores', () => {
  it('una ruta inexistente responde 404 con el formato global', async () => {
    const res = await request(createApp()).get('/no-existe');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: { code: 'NOT_FOUND', message: 'Ruta no encontrada' } });
  });

  it('un AppError lanzado en una ruta conserva status, code y details', async () => {
    const app = express();
    app.get('/boom', () => {
      throw new AppError(418, 'TEAPOT', 'Soy una tetera', { cups: 0 });
    });
    app.use(errorHandler);

    const res = await request(app).get('/boom');

    expect(res.status).toBe(418);
    expect(res.body).toEqual({
      error: { code: 'TEAPOT', message: 'Soy una tetera', details: { cups: 0 } },
    });
  });

  it('un error inesperado responde 500 sin filtrar el detalle', async () => {
    const app = express();
    app.get('/boom', () => {
      throw new Error('detalle interno');
    });
    app.use(errorHandler);

    const res = await request(app).get('/boom');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: { code: 'INTERNAL_ERROR', message: 'Error interno' } });
  });

  it('un JSON mal formado responde 400', async () => {
    const res = await request(createApp())
      .post('/health')
      .set('content-type', 'application/json')
      .send('{mal');

    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ error: { code: 'INVALID_BODY' } });
  });
});

describe('GET /', () => {
  it('responde con el nombre y la versión de la API', async () => {
    const res = await request(createApp()).get('/');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ name: 'FormMorph API', version: '0.1.0' });
  });
});
