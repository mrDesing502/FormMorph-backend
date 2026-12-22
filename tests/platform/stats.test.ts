import { ObjectId } from 'mongodb';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { signAccessToken } from '../../src/shared/auth/jwt.js';
import { getDb } from '../../src/shared/db.js';
import { clearDb, startTestDb, stopTestDb } from '../helpers/db.js';

const NOW = new Date('2026-06-15T12:00:00.000Z');

beforeAll(startTestDb);
afterAll(stopTestDb);
beforeEach(async () => {
  await clearDb();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

interface StatsBody {
  orgsByStatus: Record<string, number>;
  responsesPerDay: { date: string; count: number }[];
  inactiveOrgs: { id: string; name: string; lastResponseAt: string | null }[];
  nearLimit: { id: string; name: string; used: number; limit: number; ratio: number }[];
}

const col = async (name: string) => (await getDb()).collection(name);

async function insertOrg(orgName: string, status: string, maxResponsesPerMonth = 100) {
  const { insertedId } = await (await col('orgs')).insertOne({
    orgName,
    status,
    contactEmail: `${new ObjectId().toHexString()}@example.com`,
    limits: { maxForms: 20, maxResponsesPerMonth },
    createdAt: new Date(),
    encryptedDek: 'dek-sembrada',
  });
  return insertedId;
}

async function insertResponses(orgId: ObjectId, at: string, count = 1) {
  await (await col('responses')).insertMany(
    Array.from({ length: count }, () => ({
      orgId,
      formId: new ObjectId(),
      version: 1,
      answers: { comentario: 'respuesta-sembrada' },
      sensitive: { email: 'cifrado-sembrado' },
      submittedAt: new Date(at),
    })),
  );
}

async function getStats(token?: string) {
  const bearer =
    token ?? (await signAccessToken({ sub: new ObjectId().toHexString(), kind: 'platform' }));
  const res = await request(createApp())
    .get('/v1/platform/stats')
    .set('Authorization', `Bearer ${bearer}`);
  return { status: res.status, body: res.body as StatsBody, text: res.text };
}

const perDay = (counts: Record<string, number>) =>
  Array.from({ length: 30 }, (_, i) => {
    const date = new Date(Date.UTC(2026, 4, 17 + i)).toISOString().slice(0, 10);
    return { date, count: counts[date] ?? 0 };
  });

describe('GET /v1/platform/stats', () => {
  it('agrega estados, respuestas por día, inactivas y cercanas al límite', async () => {
    const north = await insertOrg('Norte', 'active', 10);
    const south = await insertOrg('Sur', 'active');
    const east = await insertOrg('Este', 'active');
    await insertOrg('Pendiente', 'pending');

    await insertResponses(north, '2026-06-15T11:00:00.000Z', 5);
    await insertResponses(north, '2026-06-01T00:00:00.000Z', 3);
    // Mes anterior: cuenta en los 30 días, no en el cupo.
    await insertResponses(north, '2026-05-31T23:59:59.999Z');
    // Un milisegundo antes de la ventana de 30 días.
    await insertResponses(south, '2026-05-16T23:59:59.999Z');
    await insertResponses(south, '2026-04-01T10:00:00.000Z', 2);

    const res = await getStats();

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      orgsByStatus: { pending: 1, active: 3, rejected: 0, suspended: 0 },
      responsesPerDay: perDay({ '2026-05-31': 1, '2026-06-01': 3, '2026-06-15': 5 }),
      inactiveOrgs: [
        { id: east.toHexString(), name: 'Este', lastResponseAt: null },
        { id: south.toHexString(), name: 'Sur', lastResponseAt: '2026-05-16T23:59:59.999Z' },
      ],
      nearLimit: [{ id: north.toHexString(), name: 'Norte', used: 8, limit: 10, ratio: 0.8 }],
    });
    for (const leak of ['answers', 'sensitive', 'encrypted', 'sembrad', 'comentario', '@']) {
      expect(res.text).not.toContain(leak);
    }
  });

  it('cuenta el primer día de la ventana y ordena el cupo sin las de límite 0 o bajo 80 %', async () => {
    const full = await insertOrg('Llena', 'suspended', 4);
    const over = await insertOrg('Pasada', 'active', 4);
    const under = await insertOrg('Holgada', 'active', 10);
    const zero = await insertOrg('Sin cupo', 'active', 0);

    await insertResponses(full, '2026-06-10T08:00:00.000Z', 4);
    await insertResponses(over, '2026-06-10T08:00:00.000Z', 5);
    await insertResponses(under, '2026-06-10T08:00:00.000Z', 7);
    await insertResponses(zero, '2026-05-17T00:00:00.000Z');
    await insertResponses(zero, '2026-06-10T08:00:00.000Z');

    const { body } = await getStats();

    expect(body.responsesPerDay).toEqual(perDay({ '2026-05-17': 1, '2026-06-10': 17 }));
    expect(body.inactiveOrgs).toEqual([]);
    expect(body.nearLimit).toEqual([
      { id: over.toHexString(), name: 'Pasada', used: 5, limit: 4, ratio: 1.25 },
      { id: full.toHexString(), name: 'Llena', used: 4, limit: 4, ratio: 1 },
    ]);
  });

  it('sin datos devuelve ceros y listas vacías', async () => {
    const { body } = await getStats();

    expect(body).toEqual({
      orgsByStatus: { pending: 0, active: 0, rejected: 0, suspended: 0 },
      responsesPerDay: perDay({}),
      inactiveOrgs: [],
      nearLimit: [],
    });
  });

  it('rechaza peticiones sin token o con token de organización', async () => {
    const orgToken = await signAccessToken({
      sub: new ObjectId().toHexString(),
      kind: 'org',
      orgId: new ObjectId().toHexString(),
      role: 'owner',
    });

    expect((await request(createApp()).get('/v1/platform/stats')).status).toBe(401);
    expect((await getStats(orgToken)).status).toBe(401);
  });
});
