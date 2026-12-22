import { z } from 'zod';

const date = z.iso.datetime({ offset: true }).transform((value) => new Date(value));

export const listResponsesSchema = z.object({
  version: z.coerce.number().int().positive().optional(),
  from: date.optional(),
  to: date.optional(),
  limit: z.coerce.number().int().positive().default(20),
  cursor: z.string().optional(),
});

export const revealSchema = z.object({ reveal: z.enum(['true', 'false']).default('false') });

export const eraseSchema = z
  .strictObject({
    email: z.string().trim().min(1).max(254).optional(),
    phone: z.string().trim().min(1).max(40).optional(),
  })
  .refine(
    (input) => input.email !== undefined || input.phone !== undefined,
    'Indica un email o un teléfono',
  );

export type ListResponsesQuery = z.infer<typeof listResponsesSchema>;
export type EraseInput = z.infer<typeof eraseSchema>;
