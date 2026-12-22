import { z } from 'zod';

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));

export const acceptInviteSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email,
  password: z.string().min(12, 'Mínimo 12 caracteres').max(200),
});

export const loginSchema = z.object({
  email,
  password: z.string().min(1).max(200),
  // Solo hace falta si el usuario pertenece a varias organizaciones.
  orgId: z
    .string()
    .regex(/^[0-9a-f]{24}$/i, 'orgId inválido')
    .optional(),
});

export type AcceptInviteInput = z.infer<typeof acceptInviteSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
