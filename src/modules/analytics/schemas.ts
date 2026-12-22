import { z } from 'zod';
import { fieldKeySchema } from '../forms/field-types.js';

const date = z.iso.datetime({ offset: true }).transform((value) => new Date(value));

export const statsQuerySchema = z.object({
  version: z.coerce.number().int().positive().optional(),
  from: date.optional(),
  to: date.optional(),
  granularity: z.enum(['day', 'week']).default('day'),
  /** JSON de una `Condition`; se valida aparte. */
  segment: z.string().max(4000).optional(),
});

export const compareQuerySchema = z.object({
  fieldKey: fieldKeySchema,
  versions: z
    .string()
    .regex(/^[1-9]\d{0,8}(,[1-9]\d{0,8}){0,9}$/, 'Lista de versiones inválida')
    .transform((value) => [...new Set(value.split(',').map(Number))]),
});
