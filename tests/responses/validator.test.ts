import { Ajv } from 'ajv';
import { ObjectId } from 'mongodb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fieldDefSchema, type Condition, type FieldDef } from '../../src/modules/forms/field-types.js';
import { buildJsonSchema } from '../../src/modules/forms/json-schema.js';
import { assertValidFields } from '../../src/modules/forms/service.js';
import { evaluate } from '../../src/modules/responses/conditions.js';
import {
  validateSubmission,
  type ValidatableVersion,
} from '../../src/modules/responses/validator.js';

afterEach(() => vi.restoreAllMocks());

const field = (input: Record<string, unknown>): FieldDef =>
  fieldDefSchema.parse({ label: 'x', ...input });

function versionOf(fields: FieldDef[], formId = new ObjectId(), version = 1): ValidatableVersion {
  return { formId, version, fields, jsonSchema: buildJsonSchema(fields) };
}

const fields = [
  field({ fieldKey: 'resolved', type: 'yes_no', required: true }),
  field({
    fieldKey: 'why',
    type: 'short_text',
    visibleIf: { fieldKey: 'resolved', op: 'eq', value: false },
    requiredIf: { fieldKey: 'resolved', op: 'eq', value: false },
  }),
  field({ fieldKey: 'detail', type: 'short_text', visibleIf: { fieldKey: 'why', op: 'answered' } }),
  field({ fieldKey: 'score', type: 'nps' }),
  field({ fieldKey: 'color', type: 'single_choice', options: ['red', 'blue'] }),
  field({ fieldKey: 'tags', type: 'multi_choice', options: ['a', 'b'] }),
  field({ fieldKey: 'mail', type: 'email', sensitive: true }),
];

const submit = (answers: Record<string, unknown>) =>
  validateSubmission(versionOf(fields), answers);

describe('evaluate', () => {
  const answers = { n: 5, s: 'x', d: '2026-03-10', m: ['a', 'b'], no: false, empty: [] };
  const cases: [Condition, boolean][] = [
    [{ fieldKey: 'n', op: 'gt', value: 4 }, true],
    [{ fieldKey: 'n', op: 'gt', value: 5 }, false],
    [{ fieldKey: 'n', op: 'gte', value: 5 }, true],
    [{ fieldKey: 'n', op: 'lt', value: 6 }, true],
    [{ fieldKey: 'n', op: 'lte', value: 4 }, false],
    [{ fieldKey: 'n', op: 'gt', value: '4' }, false],
    [{ fieldKey: 'd', op: 'lt', value: '2026-04-01' }, true],
    [{ fieldKey: 's', op: 'eq', value: 'x' }, true],
    [{ fieldKey: 's', op: 'neq', value: 'x' }, false],
    [{ fieldKey: 's', op: 'in', value: ['y', 'x'] }, true],
    [{ fieldKey: 'm', op: 'eq', value: 'b' }, true],
    [{ fieldKey: 'm', op: 'neq', value: 'c' }, true],
    [{ fieldKey: 'm', op: 'in', value: ['c', 'a'] }, true],
    [{ fieldKey: 'm', op: 'in', value: ['c'] }, false],
    [{ fieldKey: 'no', op: 'answered' }, true],
    [{ fieldKey: 'empty', op: 'answered' }, false],
    [{ fieldKey: 'missing', op: 'neq', value: 'x' }, false],
    [{ fieldKey: 'constructor', op: 'answered' }, false],
    [
      {
        all: [
          { fieldKey: 'n', op: 'eq', value: 5 },
          { any: [{ fieldKey: 's', op: 'eq', value: 'no' }, { fieldKey: 'no', op: 'answered' }] },
        ],
      },
      true,
    ],
    [{ any: [{ all: [{ fieldKey: 'n', op: 'eq', value: 1 }] }] }, false],
  ];

  it.each(cases)('%j -> %s', (condition, expected) => {
    expect(evaluate(condition, answers)).toBe(expected);
  });
});

describe('validateSubmission', () => {
  it('descarta campos ocultos (en cadena) y desconocidos', () => {
    const result = submit({ resolved: true, why: 'x', detail: 'y', other: 1 });
    expect(result).toEqual({ ok: true, answers: { resolved: true }, sensitive: {} });
  });

  it('exige required y requiredIf; los vacíos cuentan como sin respuesta', () => {
    expect(submit({ resolved: false, why: '' })).toMatchObject({
      ok: false,
      errors: [{ fieldKey: 'why', code: 'REQUIRED' }],
    });
    expect(submit({ resolved: null })).toMatchObject({
      errors: [{ fieldKey: 'resolved', code: 'REQUIRED' }],
    });
    expect(submit({ resolved: true, color: '', tags: [], mail: null })).toEqual({
      ok: true,
      answers: { resolved: true },
      sensitive: {},
    });
  });

  it.each([
    ['score', 11],
    ['score', '5'],
    ['color', 'green'],
    ['tags', ['a', 'a']],
    ['tags', ['z']],
    ['mail', 'no-es-email'],
  ])('rechaza %s = %j', (fieldKey, value) => {
    expect(submit({ resolved: true, [fieldKey]: value })).toEqual({
      ok: false,
      errors: [{ fieldKey, code: 'INVALID', message: 'Valor inválido' }],
    });
  });

  it('separa los sensibles', () => {
    expect(submit({ resolved: true, score: 0, mail: 'ana@example.com' })).toEqual({
      ok: true,
      answers: { resolved: true, score: 0 },
      sensitive: { mail: 'ana@example.com' },
    });
  });

  it('no confunde un fieldKey del prototipo con una respuesta', () => {
    const version = versionOf([field({ fieldKey: 'constructor', type: 'short_text' })]);
    expect(validateSubmission(version, {})).toMatchObject({ ok: true, answers: {} });
  });

  it('no recompila la misma versión y expulsa la menos usada al pasar de 500', () => {
    const compile = vi.spyOn(Ajv.prototype, 'compile');
    const formId = new ObjectId();
    const run = (version: number) => {
      validateSubmission(versionOf([], formId, version), {});
    };

    run(1);
    run(1);
    expect(compile).toHaveBeenCalledTimes(1);

    for (let version = 2; version <= 500; version++) run(version);
    run(1); // la 1 pasa a ser la más reciente; la más antigua es la 2
    run(501);
    expect(compile).toHaveBeenCalledTimes(501);
    run(1);
    expect(compile).toHaveBeenCalledTimes(501);
    run(2);
    expect(compile).toHaveBeenCalledTimes(502);
  });
});

describe('compatibilidad de condiciones', () => {
  const targets = [
    field({ fieldKey: 'yes', type: 'yes_no' }),
    field({ fieldKey: 'num', type: 'nps' }),
    field({ fieldKey: 'text', type: 'short_text' }),
    field({ fieldKey: 'day', type: 'date' }),
  ];
  const check = (visibleIf: Condition) =>
    () =>
      assertValidFields([...targets, field({ fieldKey: 'last', type: 'short_text', visibleIf })]);

  it.each<Condition>([
    { fieldKey: 'yes', op: 'eq', value: 'true' },
    { fieldKey: 'num', op: 'in', value: [1, '2'] },
    { fieldKey: 'text', op: 'gt', value: 'a' },
    { fieldKey: 'day', op: 'gte', value: 'ayer' },
    { any: [{ fieldKey: 'num', op: 'lt', value: '3' }] },
  ])('rechaza %j', (condition) => {
    expect(check(condition)).toThrow(
      expect.objectContaining({ status: 400, code: 'INVALID_CONDITION' }),
    );
  });

  it.each<Condition>([
    { fieldKey: 'yes', op: 'neq', value: false },
    { fieldKey: 'num', op: 'gte', value: 9 },
    { fieldKey: 'day', op: 'lt', value: '2026-01-01' },
    { fieldKey: 'text', op: 'answered' },
  ])('acepta %j', (condition) => {
    expect(check(condition)).not.toThrow();
  });
});
