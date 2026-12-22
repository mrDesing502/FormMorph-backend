import { ObjectId } from 'mongodb';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { ensureIndexes } from '../../src/shared/indexes.js';
import { clearDb, startTestDb, stopTestDb } from '../helpers/db.js';
import { col, insertMember, insertOrg } from '../helpers/members.js';

beforeAll(async () => {
  await startTestDb();
  await ensureIndexes();
});
afterAll(stopTestDb);
beforeEach(clearDb);

const field = (fieldKey: string, type: string, extra: object = {}) => ({
  fieldKey,
  type,
  label: fieldKey,
  ...extra,
});
const fields = [
  field('plan', 'single_choice', { options: ['free', 'pro', 'max'] }),
  field('tags', 'multi_choice', { options: ['a', 'b'] }),
  field('again', 'yes_no'),
  field('age', 'number'),
  field('score', 'scale', { min: 1, max: 5 }),
  field('nps', 'nps'),
  field('comment', 'short_text'),
];
const email = field('email', 'email', { sensitive: true });

/** 20 respuestas: plan 12/5/3, nps 10 promotores, 4 pasivos y 6 detractores. */
const answersOf = (i: number) => ({
  plan: i < 12 ? 'free' : i < 17 ? 'pro' : 'max',
  tags: i < 8 ? ['a', 'b'] : ['a'],
  again: i < 15,
  age: i + 1,
  score: i < 10 ? 2 : 5,
  nps: i < 10 ? 10 : i < 14 ? 7 : 3,
  ...(i < 5 ? { comment: 'bien' } : {}),
});

async function setup({ anonymous = false } = {}) {
  const orgId = await insertOrg();
  await (
    await col('orgs')
  ).updateOne(
    { _id: new ObjectId(orgId) },
    { $set: { limits: { maxForms: 20, maxResponsesPerMonth: 100 } } },
  );
  const { token } = await insertMember(orgId, 'owner', `owner-${orgId}@example.com`);
  const headers = { Authorization: `Bearer ${token}` };
  const app = createApp();
  const defs = anonymous ? fields : [...fields, email];
  const created = await request(app)
    .post('/v1/forms')
    .set(headers)
    .send({ title: 'Encuesta', anonymous })
    .expect(201);
  const { id } = created.body as { id: string };
  const publish = async (next: object[] = defs) => {
    await request(app)
      .put(`/v1/forms/${id}/draft`)
      .set(headers)
      .send({ fields: next })
      .expect(200);
    await request(app).post(`/v1/forms/${id}/publish`).set(headers).expect(201);
  };
  await publish();

  const insert = async (count: number, version = 1) => {
    await (
      await col('responses')
    ).insertMany(
      Array.from({ length: count }, (_, i) => ({
        orgId: new ObjectId(orgId),
        formId: new ObjectId(id),
        version,
        answers: answersOf(i),
        sensitive: { email: `v1.secreto-${i}`, _bi: { email: `indice-${i}` } },
        // 2026-03-02 es lunes: 8 el día 2, 8 el día 3 y 4 el día 10.
        submittedAt: new Date(Date.UTC(2026, 2, i < 8 ? 2 : i < 16 ? 3 : 10, 12)),
      })),
    );
  };
  const get = (query: Record<string, string> = {}, path = 'stats') =>
    request(app).get(`/v1/forms/${id}/${path}`).query(query).set(headers);
  return { app, id, headers, publish, insert, get };
}

const segment = (value: unknown) => ({ segment: JSON.stringify(value) });

describe('GET /v1/forms/:id/stats', () => {
  it('devuelve valores exactos y nada de sensitive', async () => {
    const org = await setup();
    await org.insert(20);
    const res = await org.get();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      total: 20,
      trend: [
        { bucket: '2026-03-02', count: 8 },
        { bucket: '2026-03-03', count: 8 },
        { bucket: '2026-03-10', count: 4 },
      ],
      fields: {
        plan: { counts: { free: 12, pro: 5, max: 3 } },
        tags: { counts: { a: 20, b: 8 } },
        again: { counts: { true: 15, false: 5 } },
        age: expect.objectContaining({ avg: 10.5 }) as unknown,
        score: {
          avg: 3.5,
          distribution: [
            { min: 2, max: 2, count: 10 },
            { min: 5, max: 5, count: 10 },
          ],
        },
        nps: { nps: 20, promoters: 10, passives: 4, detractors: 6 },
        comment: { answeredRate: 0.25 },
      },
    });
    const { distribution } = (res.body as { fields: { age: { distribution: { count: number }[] } } })
      .fields.age;
    expect(distribution).toHaveLength(10);
    expect(distribution.reduce((total, bucket) => total + bucket.count, 0)).toBe(20);
    expect(res.text).not.toMatch(/email|secreto|indice-|sensitive|_bi/);
  });

  it('agrupa por semana y filtra por fechas y segmento', async () => {
    const org = await setup();
    await org.insert(20);
    const week = await org.get({ granularity: 'week' });
    expect((week.body as { trend: unknown }).trend).toEqual([
      { bucket: '2026-03-02', count: 16 },
      { bucket: '2026-03-09', count: 4 },
    ]);
    const ranged = await org.get({ from: '2026-03-03T00:00:00Z', to: '2026-03-04T00:00:00Z' });
    expect(ranged.body).toMatchObject({ total: 8 });
    const filtered = await org.get(segment({ fieldKey: 'plan', op: 'neq', value: 'free' }));
    expect(filtered.body).toMatchObject({
      total: 8,
      fields: { plan: { counts: { free: 0, pro: 5, max: 3 } } },
    });
  });

  it('publicar la v2 no cambia las estadísticas de la v1', async () => {
    const org = await setup();
    await org.insert(20);
    const before = await org.get({ version: '1' });
    await org.publish([...fields, field('extra', 'short_text')]);
    await org.insert(6, 2);
    const after = await org.get({ version: '1' });
    expect(after.body).toEqual(before.body);
    expect((await org.get()).body).toMatchObject({ total: 6 });

    const compared = await org.get({ fieldKey: 'nps', versions: '1,2' }, 'stats/compare');
    expect(compared.body).toEqual({
      fieldKey: 'nps',
      versions: [
        { version: 1, total: 20, stat: { nps: 20, promoters: 10, passives: 4, detractors: 6 } },
        { version: 2, total: 6, stat: { nps: 100, promoters: 6, passives: 0, detractors: 0 } },
      ],
    });
    const added = await org.get({ fieldKey: 'extra', versions: '1,2' }, 'stats/compare');
    expect(added.body).toMatchObject({
      versions: [{ stat: null }, { stat: { answeredRate: 0 } }],
    });
  });

  it('en un form anónimo omite los grupos de menos de 5', async () => {
    const org = await setup({ anonymous: true });
    await org.insert(20);
    const res = await org.get();
    const body = res.body as { trend: unknown; fields: Record<string, unknown> };
    // `max` tiene 3 respuestas y el 10 de marzo, 4.
    expect(body.fields.plan).toEqual({ counts: { free: 12, pro: 5 } });
    expect(body.trend).toHaveLength(2);
    // 4 pasivos: el NPS entero permitiría deducirlos.
    expect(body.fields.nps).toBeUndefined();
    // `age` en 10 rangos de 2: ninguno llega a 5.
    expect(body.fields.age).toEqual({ avg: 10.5, distribution: [] });
    expect(body.fields.comment).toEqual({ answeredRate: 0.25 });

    const small = await org.get(segment({ fieldKey: 'plan', op: 'eq', value: 'max' }));
    expect(small.body).toEqual({ total: 0, trend: [], fields: {}, suppressed: true });
  });

  it.each([
    'no-es-json',
    '{"$where":"1"}',
    '{"$expr":{"$eq":[1,1]}}',
    '{"fieldKey":"a.b","op":"eq","value":1}',
    '{"fieldKey":"$plan","op":"answered"}',
    '{"fieldKey":"email","op":"answered"}',
    '{"fieldKey":"nada","op":"answered"}',
    '{"fieldKey":"tags","op":"gt","value":"a"}',
  ])('segment=%s → 400 INVALID_SEGMENT', async (value) => {
    const org = await setup();
    const res = await org.get({ segment: value });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ error: { code: 'INVALID_SEGMENT' } });
  });

  it('otra organización → 404; sin token → 401; versión inexistente → 404', async () => {
    const mine = await setup();
    const other = await setup();
    const url = `/v1/forms/${mine.id}/stats`;
    await request(mine.app).get(url).set(other.headers).expect(404);
    await request(mine.app)
      .get(`${url}/compare`)
      .query({ fieldKey: 'nps', versions: '1' })
      .set(other.headers)
      .expect(404);
    await request(mine.app).get(url).expect(401);
    await mine.get({ version: '9' }).expect(404);
    await mine.get({ fieldKey: 'email', versions: '1' }, 'stats/compare').expect(404);
  });
});
