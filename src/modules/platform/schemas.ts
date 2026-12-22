import { z } from 'zod';

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));

// `totp` opcional: su falta responde el mismo 401 que un código incorrecto.
export const loginSchema = z.object({
  email,
  password: z.string().min(1).max(200),
  totp: z.string().max(10).optional(),
});

export const superadminSchema = z.object({
  email,
  password: z.string().min(12, 'Mínimo 12 caracteres').max(200),
});

export const listOrgsSchema = z.object({
  status: z.enum(['pending', 'active', 'rejected', 'suspended']).optional(),
  limit: z.coerce.number().int().positive().default(20),
  cursor: z
    .string()
    .regex(/^[0-9a-f]{24}$/i, 'cursor inválido')
    .optional(),
});

export const rejectSchema = z.object({ reason: z.string().trim().min(2).max(500) });

export const limitsSchema = z
  .strictObject({
    maxForms: z.number().int().min(0).max(10_000).optional(),
    maxResponsesPerMonth: z.number().int().min(0).max(10_000_000).optional(),
  })
  .refine(
    (value) => value.maxForms !== undefined || value.maxResponsesPerMonth !== undefined,
    'Indica al menos un límite',
  );

export type LoginInput = z.infer<typeof loginSchema>;
export type ListOrgsQuery = z.infer<typeof listOrgsSchema>;
export type LimitsInput = z.infer<typeof limitsSchema>;
