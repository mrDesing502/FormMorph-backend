import { z } from 'zod';

const text = (max: number) => z.string().trim().min(2).max(max);

export const orgRequestSchema = z.object({
  orgName: text(120),
  industry: text(80),
  contactName: text(120),
  contactEmail: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  contactPhone: z
    .string()
    .trim()
    .regex(/^\+?[0-9 ().-]{7,20}$/, 'Teléfono inválido'),
});

export type OrgRequestInput = z.infer<typeof orgRequestSchema>;

export const orgSettingsSchema = z.strictObject({
  /** `null` desactiva el borrado automático. */
  retentionDays: z.number().int().min(1).max(3650).nullable(),
});

export type OrgSettingsInput = z.infer<typeof orgSettingsSchema>;
