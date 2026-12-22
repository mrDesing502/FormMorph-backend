import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { segmentToMatch } from '../../src/modules/analytics/segment-to-match.js';
import type { Condition } from '../../src/modules/forms/field-types.js';
import { evaluate } from '../../src/modules/responses/conditions.js';
import { clearDb, startTestDb, stopTestDb } from '../helpers/db.js';
import { col } from '../helpers/members.js';

beforeAll(startTestDb);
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
