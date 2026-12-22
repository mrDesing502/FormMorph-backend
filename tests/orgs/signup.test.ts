import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { getDb } from '../../src/shared/db.js';
import { clearDb, startTestDb, stopTestDb } from '../helpers/db.js';

beforeAll(startTestDb);
afterAll(stopTestDb);
beforeEach(clearDb);

const body = {
  orgName: 'Clínica Norte',
  industry: 'salud',
  contactName: 'Ana Pérez',
  contactEmail: 'ana@example.com',
  contactPhone: '+52 55 1234 5678',
};

// Cada app trae su propio rate limiter, así que los tests no se interfieren.
const post = (payload: object, app = createApp()) =>
  request(app).post('/v1/org-requests').send(payload);

interface ResBody {
  id: string;
  status: string;
  error: { code: string; details: { fieldErrors: Record<string, string[]> } };
}

const orgs = async () => (await getDb()).collection('orgs');

describe('POST /v1/org-requests', () => {
  it('crea la organización en pending con los límites por defecto', async () => {
    const res = await post({
      ...body,
      contactEmail: '  Ana@Example.COM ',
      status: 'active',
      limits: { maxForms: 9999 },
    });

    expect(res.status).toBe(201);
    const { id } = res.body as ResBody;
    expect(id).toMatch(/^[0-9a-f]{24}$/);
    expect(res.body).toEqual({ id, status: 'pending' });
    const saved = await (await orgs()).find().toArray();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      ...body,
      status: 'pending',
      limits: { maxForms: 20, maxResponsesPerMonth: 5000 },
    });
    expect(saved[0]?.createdAt).toBeInstanceOf(Date);
    expect(String(saved[0]?._id)).toBe(id);
  });

  it('responde 409 si hay otra solicitud pending con el mismo email', async () => {
    await post(body);
    const res = await post({ ...body, contactEmail: ' ANA@example.com' });

    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ error: { code: 'ORG_REQUEST_PENDING' } });
    expect(await (await orgs()).countDocuments()).toBe(1);
  });

  it('permite repetir el email si la solicitud anterior ya no está pending', async () => {
    await post(body);
    await (await orgs()).updateMany({}, { $set: { status: 'rejected' } });

    expect((await post(body)).status).toBe(201);
  });

  it('responde 400 con details si los campos son inválidos', async () => {
    const res = await post({
      orgName: '   ',
      industry: 7,
      contactEmail: 'no-es-email',
      contactPhone: 'abc',
    });

    expect(res.status).toBe(400);
    const { error } = res.body as ResBody;
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(Object.keys(error.details.fieldErrors).sort()).toEqual(
      ['contactEmail', 'contactName', 'contactPhone', 'industry', 'orgName'],
    );
    expect(await (await orgs()).countDocuments()).toBe(0);
  });

  it('el 6.º POST de la misma IP responde 429', async () => {
    const app = createApp();
    for (let i = 0; i < 5; i += 1) {
      const res = await post({ ...body, contactEmail: `ana${i}@example.com` }, app);
      expect(res.status).toBe(201);
    }

    const res = await post({ ...body, contactEmail: 'ana5@example.com' }, app);

    expect(res.status).toBe(429);
    expect(res.body).toMatchObject({ error: { code: 'RATE_LIMITED' } });
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    expect(await (await orgs()).countDocuments()).toBe(5);
  });
});
