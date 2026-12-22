import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { segmentToMatch } from '../../src/modules/analytics/segment-to-match.js';
import type { Condition } from '../../src/modules/forms/field-types.js';
import { evaluate } from '../../src/modules/responses/conditions.js';
import { ensureIndexes } from '../../src/shared/indexes.js';
import { clearDb, startTestDb, stopTestDb } from '../helpers/db.js';
import { setupOrg } from '../helpers/forms.js';
import { col } from '../helpers/members.js';

beforeAll(async () => {
  await startTestDb();
  await ensureIndexes();
});
afterAll(stopTestDb);
beforeEach(clearDb);

const answers: Record<string, unknown>[] = [
  {},
  { color: 'rojo', tags: ['a'], age: 20, ok: true, day: '2026-01-10' },
  { color: 'azul', tags: ['a', 'b'], age: 35, ok: false, day: '2026-03-01' },
  { color: 'verde', tags: ['c'], age: 0 },
  { color: '', tags: [], age: null },
  { color: '$where', tags: ['b', 'c'], age: 50, day: '2025-12-31' },
];

const leaves: Condition[] = [
  { fieldKey: 'color', op: 'eq', value: 'rojo' },
  { fieldKey: 'color', op: 'eq', value: '' },
  { fieldKey: 'color', op: 'eq', value: '$where' },
  { fieldKey: 'color', op: 'neq', value: 'rojo' },
  { fieldKey: 'color', op: 'in', value: ['rojo', 'azul', ''] },
  { fieldKey: 'color', op: 'answered' },
  { fieldKey: 'tags', op: 'eq', value: 'a' },
  { fieldKey: 'tags', op: 'neq', value: 'a' },
  { fieldKey: 'tags', op: 'in', value: ['b', 'c'] },
  { fieldKey: 'tags', op: 'answered' },
  { fieldKey: 'age', op: 'gt', value: 20 },
  { fieldKey: 'age', op: 'gte', value: 20 },
  { fieldKey: 'age', op: 'lt', value: 35 },
  { fieldKey: 'age', op: 'lte', value: 0 },
  { fieldKey: 'age', op: 'neq', value: 20 },
  { fieldKey: 'age', op: 'answered' },
  { fieldKey: 'ok', op: 'eq', value: false },
  { fieldKey: 'ok', op: 'neq', value: false },
  { fieldKey: 'day', op: 'gte', value: '2026-01-10' },
  { fieldKey: 'day', op: 'lt', value: '2026-01-10' },
  { fieldKey: 'missing', op: 'neq', value: 'x' },
];
const combined: Condition[] = [
  { all: [leaves[3] as Condition, leaves[11] as Condition] },
  { any: [leaves[0] as Condition, { all: [leaves[6] as Condition, leaves[16] as Condition] }] },
];

const operators = (value: unknown): string[] =>
  value === null || typeof value !== 'object'
    ? []
    : Object.entries(value).flatMap(([key, inner]) => [
        ...(key.startsWith('$') ? [key] : []),
        ...operators(inner),
      ]);

describe('segmentToMatch', () => {
  it('coincide con el evaluador en memoria', async () => {
    const collection = await col('segment_cases');
    await collection.insertMany(answers.map((entry, n) => ({ n, answers: entry })));
    for (const condition of [...leaves, ...combined]) {
      const found = await collection.find(segmentToMatch(condition)).sort({ n: 1 }).toArray();
      const expected = answers.flatMap((entry, n) => (evaluate(condition, entry) ? [n] : []));
      expect(
        found.map((doc) => doc.n as number),
        JSON.stringify(condition),
      ).toEqual(expected);
    }
  });

  it('solo usa operadores de la lista blanca', () => {
    const allowed = '$eq $ne $in $gt $gte $lt $lte $exists $and $or'.split(' ');
    for (const condition of [...leaves, ...combined]) {
      for (const operator of operators(segmentToMatch(condition))) {
        expect(allowed).toContain(operator);
      }
    }
  });

  it.each([
    { $where: 'sleep(1000)' },
    { $expr: { $eq: [1, 1] } },
    { fieldKey: 'a.b', op: 'eq', value: 1 },
    { fieldKey: '$where', op: 'eq', value: 1 },
    { fieldKey: 'color', op: 'eq', value: { $ne: null } },
    { fieldKey: 'color', op: 'regex', value: 'a' },
    { fieldKey: 'color', op: 'eq', value: 'a', $where: '1' },
    { all: [{ fieldKey: 'color', op: 'answered' }], $expr: {} },
  ])('rechaza %j con INVALID_SEGMENT', (input) => {
    expect(() => segmentToMatch(input as unknown as Condition)).toThrow(
      expect.objectContaining({ status: 400, code: 'INVALID_SEGMENT' }),
    );
  });
});

const pro: Condition = { fieldKey: 'plan', op: 'eq', value: 'pro' };
const badSegments = [
  { fieldKey: '$where', op: 'eq', value: 'x' },
  { fieldKey: 'a.b', op: 'eq', value: 'x' },
  { $expr: {} },
  { fieldKey: 'missing', op: 'answered' },
  { fieldKey: 'email', op: 'answered' },
  { fieldKey: 'age', op: 'eq', value: 'veinte' },
];

describe('segmentos guardados', () => {
  it('guarda y lista, aislado por organización y paginado', async () => {
    const org = await setupOrg();
    const other = await setupOrg();
    const form = await org.form();
    const second = await org.form();
    const save = (formId: string, name: string, headers = org.editor.headers) =>
      request(org.app).post('/v1/segments').set(headers).send({ name, formId, segment: pro });

    const a = await save(form.id, 'A').expect(201);
    expect(a.body).toMatchObject({ name: 'A', formId: form.id, segment: pro });
    await save(form.id, 'B', org.owner.headers).expect(201);
    await save(second.id, 'C').expect(201);
    await save(form.id, 'X', org.viewer.headers).expect(403);
    await save(form.id, 'X', other.owner.headers).expect(404);

    const list = async (query: object, headers = org.viewer.headers) => {
      const res = await request(org.app).get('/v1/segments').query(query).set(headers).expect(200);
      const body = res.body as { items: { name: string }[]; nextCursor: string | null };
      return { names: body.items.map((item) => item.name), cursor: body.nextCursor };
    };
    expect((await list({})).names).toEqual(['C', 'B', 'A']);
    const first = await list({ formId: form.id, limit: 1 });
    expect(first.names).toEqual(['B']);
    expect((await list({ formId: form.id, cursor: first.cursor })).names).toEqual(['A']);
    expect((await list({}, other.owner.headers)).names).toEqual([]);
    await request(org.app)
      .get('/v1/segments')
      .query({ formId: form.id })
      .set(other.owner.headers)
      .expect(404);
  });

  it('valida nombre y segmento', async () => {
    const org = await setupOrg();
    const form = await org.form();
    const post = (body: object) =>
      request(org.app).post('/v1/segments').set(org.owner.headers).send(body);

    for (const segment of badSegments) {
      const res = await post({ name: 'S', formId: form.id, segment }).expect(400);
      expect(res.body).toMatchObject({ error: { code: 'INVALID_SEGMENT' } });
    }
    await post({ name: 'S', formId: form.id }).expect(400);
    for (const name of ['', '   ', 'x'.repeat(121)]) {
      await post({ name, formId: form.id, segment: pro }).expect(400);
    }
    expect(await (await col('segments')).countDocuments()).toBe(0);
  });
});

describe('POST /v1/forms/:id/segments/preview', () => {
  const answers = (plan: string) => ({ name: 'Ana', plan, email: 'a@example.com' });

  it('devuelve el conteo y las estadísticas del segmento', async () => {
    const org = await setupOrg();
    const other = await setupOrg();
    const form = await org.form();
    await form.submit(answers('pro'));
    await form.submit(answers('pro'), false);
    await form.submit(answers('free'));
    const url = `/v1/forms/${form.id}/segments/preview`;

    const res = await request(org.app)
      .post(url)
      .set(org.viewer.headers)
      .send({ segment: pro })
      .expect(200);
    expect(res.body).toMatchObject({
      count: 2,
      stats: { total: 2, fields: { plan: { counts: { pro: 2, free: 0 } } } },
    });
    expect(JSON.stringify(res.body)).not.toContain('a@example.com');

    await request(org.app).post(url).set(other.owner.headers).send({ segment: pro }).expect(404);
    for (const segment of badSegments) {
      await request(org.app).post(url).set(org.owner.headers).send({ segment }).expect(400);
    }
  });

  it('en anónimo no publica grupos de menos de 5', async () => {
    const org = await setupOrg();
    const form = await org.form({
      anonymous: true,
      fields: [{ fieldKey: 'plan', type: 'single_choice', label: 'Plan', options: ['free', 'pro'] }],
    });
    await form.submit({ plan: 'pro' });
    const res = await request(org.app)
      .post(`/v1/forms/${form.id}/segments/preview`)
      .set(org.owner.headers)
      .send({ segment: pro })
      .expect(200);
    expect(res.body).toMatchObject({ count: 0, stats: { suppressed: true } });
  });
});
