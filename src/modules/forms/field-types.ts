import { z } from 'zod';

// --- Condiciones (también las usa el filtro de segmentos) ---

export type ConditionScalar = string | number | boolean;

export type Condition =
  | { fieldKey: string; op: 'eq' | 'neq'; value: ConditionScalar }
  | { fieldKey: string; op: 'in'; value: ConditionScalar[] }
  | { fieldKey: string; op: 'gt' | 'gte' | 'lt' | 'lte'; value: string | number }
  | { fieldKey: string; op: 'answered' }
  | { all: Condition[] }
  | { any: Condition[] };

const MAX_CONDITION_DEPTH = 4;
const MAX_CONDITION_CHILDREN = 20;
const MAX_TEXT = 200;

// Sin `.` ni `$`: una condición nunca puede convertirse en una ruta u operador de Mongo.
export const fieldKeySchema = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,39}$/, 'fieldKey inválido');

const scalar = z.union([z.string().max(MAX_TEXT), z.number(), z.boolean()]);

const leafSchema = z.discriminatedUnion('op', [
  z.strictObject({ fieldKey: fieldKeySchema, op: z.enum(['eq', 'neq']), value: scalar }),
  z.strictObject({
    fieldKey: fieldKeySchema,
    op: z.literal('in'),
    value: z.array(scalar).min(1).max(100),
  }),
  z.strictObject({
    fieldKey: fieldKeySchema,
    op: z.enum(['gt', 'gte', 'lt', 'lte']),
    value: z.union([z.string().max(MAX_TEXT), z.number()]),
  }),
  z.strictObject({ fieldKey: fieldKeySchema, op: z.literal('answered') }),
]);

// Se construye por niveles (sin `z.lazy`): un JSON muy anidado no puede agotar la pila.
function conditionOfDepth(depth: number): z.ZodType<Condition> {
  if (depth === 0) return leafSchema;
  const children = z.array(conditionOfDepth(depth - 1)).min(1).max(MAX_CONDITION_CHILDREN);
  return z.union([
    leafSchema,
    z.strictObject({ all: children }),
    z.strictObject({ any: children }),
  ]);
}

export const conditionSchema = conditionOfDepth(MAX_CONDITION_DEPTH);

/** Campos a los que apunta una condición. */
export function conditionFieldKeys(condition: Condition): string[] {
  if ('all' in condition) return condition.all.flatMap(conditionFieldKeys);
  if ('any' in condition) return condition.any.flatMap(conditionFieldKeys);
  return [condition.fieldKey];
}

// --- Campos ---

const base = {
  fieldKey: fieldKeySchema,
  label: z.string().trim().min(1).max(500),
  required: z.boolean().default(false),
  sensitive: z.boolean().default(false),
  visibleIf: conditionSchema.optional(),
  requiredIf: conditionSchema.optional(),
};

const simple = <T extends string>(type: T) => z.strictObject({ ...base, type: z.literal(type) });

const choice = <T extends string>(type: T) =>
  z.strictObject({
    ...base,
    type: z.literal(type),
    options: z
      .array(z.string().trim().min(1).max(MAX_TEXT))
      .min(1)
      .max(100)
      .refine((options) => new Set(options).size === options.length, 'Opciones repetidas'),
  });

const scaleBound = z.number().int().min(-100).max(100);

export const fieldDefSchema = z.discriminatedUnion('type', [
  simple('short_text'),
  simple('long_text'),
  simple('email'),
  simple('phone'),
  simple('date'),
  simple('yes_no'),
  simple('nps'), // siempre 0–10
  choice('single_choice'),
  choice('multi_choice'),
  z
    .strictObject({
      ...base,
      type: z.literal('number'),
      min: z.number().optional(),
      max: z.number().optional(),
    })
    .refine(
      ({ min, max }) => min === undefined || max === undefined || min < max,
      { message: 'min debe ser menor que max', path: ['min'] },
    ),
  z
    .strictObject({ ...base, type: z.literal('scale'), min: scaleBound, max: scaleBound })
    .refine(({ min, max }) => min < max, { message: 'min debe ser menor que max', path: ['min'] }),
]);

export type FieldDef = z.infer<typeof fieldDefSchema>;
