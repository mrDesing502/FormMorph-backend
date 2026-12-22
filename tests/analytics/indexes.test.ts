import { ObjectId, type Document } from 'mongodb';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { seedResponses } from '../../src/modules/responses/seed.js';
import { ensureIndexes } from '../../src/shared/indexes.js';
import { clearDb, startTestDb, stopTestDb } from '../helpers/db.js';
import { col } from '../helpers/members.js';

beforeAll(async () => {
  await startTestDb();
  await ensureIndexes();
});
afterAll(stopTestDb);
beforeEach(clearDb);

const keys = async (name: string) =>
  (await (await col(name)).listIndexes().toArray()).map(({ key }: Document) =>
    Object.keys(key as object).join(','),
  );

const EXPECTED: Record<string, string[]> = {
  responses: [
    'orgId,formId,version,submittedAt',
    'orgId,sensitive._bi.email',
    'orgId,sensitive._bi.phone',
    'orgId,submittedAt',
    'orgId,formId,fingerprintHash,submittedAt',
    'submittedAt',
  ],
  forms: ['slug'],
  form_versions: ['formId,version'],
  invites: ['tokenHash'],
  audit_log: ['orgId,at'],
  users: ['email'],
  memberships: ['orgId,userId', 'userId'],
  platform_users: ['email'],
  orgs: ['contactEmail'],
  templates: ['industry'],
};

describe('ensureIndexes', () => {
  it('es idempotente y crea los índices esperados', async () => {
    await ensureIndexes();
    await ensureIndexes();
    for (const [name, expected] of Object.entries(EXPECTED)) {
      expect((await keys(name)).sort(), name).toEqual(['_id', ...expected].sort());
    }
  });

  it('rechaza emails y membresías duplicados', async () => {
    const users = await col('users');
    await users.insertOne({ email: 'a@example.com' });
    await expect(users.insertOne({ email: 'a@example.com' })).rejects.toMatchObject({
      code: 11000,
    });

    const memberships = await col('memberships');
    const membership = { orgId: new ObjectId(), userId: new ObjectId() };
    await memberships.insertOne({ ...membership });
    await expect(memberships.insertOne({ ...membership })).rejects.toMatchObject({ code: 11000 });
  });

  it('dos solicitudes simultáneas con el mismo email: una 201 y la otra 409', async () => {
    const app = createApp();
    const send = () =>
      request(app).post('/v1/org-requests').send({
        orgName: 'Clínica Norte',
        industry: 'salud',
        contactName: 'Ana Pérez',
        contactEmail: 'ana@example.com',
        contactPhone: '+52 55 1234 5678',
      });
    const results = await Promise.all([send(), send(), send()]);

    expect(results.map((res) => res.status).sort()).toEqual([201, 409, 409]);
    const rejected = results.find((res) => res.status === 409);
    expect(rejected?.body).toMatchObject({ error: { code: 'ORG_REQUEST_PENDING' } });
    expect(await (await col('orgs')).countDocuments()).toBe(1);
  });
});

describe('consultas de responses con la semilla', () => {
  const orgId = new ObjectId();
  const formId = new ObjectId();

  async function seedForm() {
    await (await col('forms')).insertOne({ _id: formId, orgId, slug: 'seedform01', currentVersion: 1 });
    await (await col('form_versions')).insertOne({
      orgId,
      formId,
      version: 1,
      fields: [
        { fieldKey: 'nps', type: 'nps' },
        { fieldKey: 'canales', type: 'multi_choice', options: ['web', 'tienda'] },
        { fieldKey: 'email', type: 'email', sensitive: true },
      ],
      jsonSchema: {
        type: 'object',
        properties: {
          nps: { type: 'integer', minimum: 0, maximum: 10 },
          canales: { type: 'array', items: { type: 'string', enum: ['web', 'tienda'] } },
          email: { type: 'string', format: 'email' },
        },
        additionalProperties: false,
      },
    });
  }

  const plan = async (filter: Document) => {
    const explain = await (await col('responses')).find(filter).explain('executionStats');
    return JSON.stringify((explain['queryPlanner'] as Document)['winningPlan']);
  };

  it('siembra sin datos sensibles y usa índices', async () => {
    await seedForm();
    expect(await seedResponses({ orgId, formId, count: 2000 })).toBe(2000);

    const responses = await col('responses');
    expect(await responses.countDocuments({ orgId, sensitive: {} })).toBe(2000);
    expect(await responses.countDocuments({ 'answers.email': { $exists: true } })).toBe(0);

    const submittedAt = { $gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) };
    for (const filter of [
      { orgId, formId, version: 1, submittedAt },
      { orgId, submittedAt },
      { orgId, $or: [{ 'sensitive._bi.email': 'x' }, { 'sensitive._bi.phone': 'y' }] },
    ]) {
      const winning = await plan(filter);
      expect(winning).toContain('IXSCAN');
      expect(winning).not.toContain('COLLSCAN');
    }
  });

  it('no siembra en el formulario de otra organización', async () => {
    await seedForm();
    await expect(seedResponses({ orgId: new ObjectId(), formId, count: 1 })).rejects.toMatchObject({
      status: 404,
    });
  });
});
