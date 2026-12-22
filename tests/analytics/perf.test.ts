import { ObjectId, type Document } from 'mongodb';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { comparePipeline, statsPipeline } from '../../src/modules/analytics/pipelines.js';
import { segmentToMatch } from '../../src/modules/analytics/segment-to-match.js';
import { fieldDefSchema } from '../../src/modules/forms/field-types.js';
import { seedResponses } from '../../src/modules/responses/seed.js';
import { ensureIndexes } from '../../src/shared/indexes.js';
import { startTestDb, stopTestDb } from '../helpers/db.js';
import { col, insertMember, insertOrg } from '../helpers/members.js';

const COUNT = 10_000;
const MAX_MS = 500;

const fields = [
  { fieldKey: 'plan', type: 'single_choice', options: ['free', 'pro', 'max'] },
  { fieldKey: 'tags', type: 'multi_choice', options: ['a', 'b', 'c'] },
  { fieldKey: 'age', type: 'number' },
  { fieldKey: 'score', type: 'scale', min: 1, max: 5 },
  { fieldKey: 'nps', type: 'nps' },
  { fieldKey: 'comment', type: 'short_text' },
].map((def) => fieldDefSchema.parse({ label: def.fieldKey, ...def }));
const segment = { fieldKey: 'plan', op: 'eq', value: 'pro' } as const;

let app: ReturnType<typeof createApp>;
let orgId: string;
let formId: string;
let headers: { Authorization: string };
const quietFormId = new ObjectId();

beforeAll(async () => {
  await startTestDb();
  await ensureIndexes();
  orgId = await insertOrg();
  await (
    await col('orgs')
  ).updateOne(
    { _id: new ObjectId(orgId) },
    { $set: { limits: { maxForms: 20, maxResponsesPerMonth: 100 } } },
  );
  const { token } = await insertMember(orgId, 'owner');
  headers = { Authorization: `Bearer ${token}` };
  app = createApp();
  const created = await request(app).post('/v1/forms').set(headers).send({ title: 'Carga' });
  formId = (created.body as { id: string }).id;
  // Respuestas viejas de otro formulario: el peor caso de la lista paginada.
  await (await col('responses')).insertMany(
    Array.from({ length: 5 }, () => ({ orgId: new ObjectId(orgId), formId: quietFormId })),
  );
  for (let version = 1; version <= 2; version += 1) {
    await request(app).put(`/v1/forms/${formId}/draft`).set(headers).send({ fields }).expect(200);
    await request(app).post(`/v1/forms/${formId}/publish`).set(headers).expect(201);
    await seedResponses({ orgId, formId: new ObjectId(formId), count: COUNT });
  }
}, 120_000);
afterAll(stopTestDb);

/** Plan ganador; los descartados no cuentan. */
function winningPlans(explain: unknown): string {
  if (Array.isArray(explain)) return explain.map(winningPlans).join('');
  if (explain === null || typeof explain !== 'object') return '';
  return Object.entries(explain)
    .map(([key, value]) => (key === 'winningPlan' ? JSON.stringify(value) : winningPlans(value)))
    .join('');
}

async function explainAggregate(pipeline: Document[]): Promise<string> {
  const stages = [{ $match: { orgId: new ObjectId(orgId) } }, ...pipeline];
  return winningPlans(await (await col('responses')).aggregate(stages).explain());
}

describe(`rendimiento con ${COUNT} respuestas por versión`, () => {
  it.each([
    ['stats', 'stats', {}],
    ['stats semanal con fechas', 'stats', { granularity: 'week', from: '2000-01-01T00:00:00Z' }],
    ['stats con segmento', 'stats', { segment: JSON.stringify(segment) }],
    ['compare', 'stats/compare', { fieldKey: 'nps', versions: '1,2' }],
    ['lista de respuestas', 'responses', { limit: '100' }],
  ])(`%s responde en menos de ${MAX_MS} ms`, async (name, path, query) => {
    const start = performance.now();
    await request(app).get(`/v1/forms/${formId}/${path}`).query(query).set(headers).expect(200);
    const elapsed = performance.now() - start;
    process.stdout.write(`perf ${name}: ${Math.round(elapsed)} ms\n`);
    expect(elapsed).toBeLessThan(MAX_MS);
  });

  it('los $match usan índice', async () => {
    const id = new ObjectId(formId);
    const filter = { formId: id, versions: [2] };
    const byVersion = new Map([1, 2].map((v) => [v, fields[4]]));
    const pipelines = [
      statsPipeline(filter, fields, 'day'),
      statsPipeline({ ...filter, from: new Date(0) }, fields, 'week'),
      statsPipeline({ ...filter, segment: segmentToMatch(segment) }, fields, 'day'),
      comparePipeline({ formId: id, versions: [1, 2] }, byVersion),
    ];
    for (const pipeline of pipelines) {
      const plan = await explainAggregate(pipeline);
      expect(plan).toContain('IXSCAN');
      expect(plan).not.toContain('COLLSCAN');
    }
  });

  it.each([
    ['formulario con 20 000', () => new ObjectId(formId), 101],
    ['formulario pequeño y antiguo', () => quietFormId, 5],
  ])('la primera página de un %s solo lee lo que devuelve', async (name, form, expected) => {
    const explain = await (await col('responses'))
      .find({ formId: form(), orgId: new ObjectId(orgId) })
      .sort({ _id: -1 })
      .limit(101)
      .explain('executionStats');
    const plan = winningPlans(explain);
    expect(plan).toContain('IXSCAN');
    expect(plan).not.toContain('COLLSCAN');
    const { totalDocsExamined } = explain.executionStats as { totalDocsExamined: number };
    process.stdout.write(`perf lista (${name}): ${totalDocsExamined} documentos examinados\n`);
    expect(totalDocsExamined).toBeLessThanOrEqual(expected);
  });
});
