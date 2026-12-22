import type { Condition, ConditionScalar, FieldDef } from '../forms/field-types.js';

/** Sin respuesta: lo que cuenta como vacío para `required` y `answered`. */
export function isEmpty(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    value === '' ||
    (Array.isArray(value) && value.length === 0)
  );
}

function compare(answer: unknown, value: string | number): number | null {
  if (typeof answer === 'number' && typeof value === 'number') return answer - value;
  // Fechas `YYYY-MM-DD`: el orden de texto es el cronológico.
  if (typeof answer === 'string' && typeof value === 'string') {
    if (answer === value) return 0;
    return answer < value ? -1 : 1;
  }
  return null;
}

/**
 * Sobre un campo sin respuesta toda comparación es falsa, también `neq`.
 * En `multi_choice` (array): `eq` = contiene, `neq` = no contiene, `in` = contiene alguna.
 */
export function evaluate(condition: Condition, answers: Record<string, unknown>): boolean {
  if ('all' in condition) return condition.all.every((child) => evaluate(child, answers));
  if ('any' in condition) return condition.any.some((child) => evaluate(child, answers));

  // `hasOwn`: un fieldKey como `constructor` no puede leer el prototipo.
  const answer = Object.hasOwn(answers, condition.fieldKey)
    ? answers[condition.fieldKey]
    : undefined;
  if (isEmpty(answer)) return false;
  if (condition.op === 'answered') return true;

  const given: unknown[] = Array.isArray(answer) ? answer : [answer];
  switch (condition.op) {
    case 'eq':
      return given.includes(condition.value);
    case 'neq':
      return !given.includes(condition.value);
    case 'in': {
      const allowed: unknown[] = condition.value;
      return given.some((item) => allowed.includes(item));
    }
    default: {
      const result = compare(answer, condition.value);
      if (result === null) return false;
      if (condition.op === 'gt') return result > 0;
      if (condition.op === 'gte') return result >= 0;
      if (condition.op === 'lt') return result < 0;
      return result <= 0;
    }
  }
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function scalarType(field: FieldDef): 'string' | 'number' | 'boolean' {
  if (field.type === 'yes_no') return 'boolean';
  return field.type === 'number' || field.type === 'scale' || field.type === 'nps'
    ? 'number'
    : 'string';
}

/** `fieldKey` de la primera condición cuyo `op`/`value` no encaja con el tipo del campo. */
export function incompatibleTarget(
  condition: Condition,
  fields: ReadonlyMap<string, FieldDef>,
): string | undefined {
  if ('all' in condition || 'any' in condition) {
    const children = 'all' in condition ? condition.all : condition.any;
    for (const child of children) {
      const target = incompatibleTarget(child, fields);
      if (target !== undefined) return target;
    }
    return undefined;
  }
  const field = fields.get(condition.fieldKey);
  if (!field || condition.op === 'answered') return undefined;

  const type = scalarType(field);
  const matches = (value: ConditionScalar) => typeof value === type;
  let ok: boolean;
  if (condition.op === 'eq' || condition.op === 'neq') ok = matches(condition.value);
  else if (condition.op === 'in') ok = condition.value.every(matches);
  else if (field.type === 'date') {
    ok = typeof condition.value === 'string' && ISO_DATE.test(condition.value);
  } else ok = type === 'number' && matches(condition.value);
  return ok ? undefined : condition.fieldKey;
}
