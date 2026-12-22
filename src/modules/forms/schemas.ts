import { z } from 'zod';
import { fieldDefSchema } from './field-types.js';

const title = z.string().trim().min(1).max(200);

export const settingsSchema = z.strictObject({
  consentText: z.string().trim().min(1).max(2000).optional(),
});

export const createFormSchema = z.strictObject({
  title,
  anonymous: z.boolean().default(false),
});

export const draftSchema = z.strictObject({
  fields: z.array(fieldDefSchema).max(100),
  settings: settingsSchema.default({}),
});

export const updateFormSchema = z
  .strictObject({
    title: title.optional(),
    anonymous: z.boolean().optional(),
    closesAt: z.iso
      .datetime({ offset: true })
      .transform((value) => new Date(value))
      .nullable()
      .optional(),
    maxResponses: z.number().int().positive().nullable().optional(),
  })
  .refine((input) => Object.keys(input).length > 0, 'No hay nada que cambiar');

export const listFormsSchema = z.object({
  limit: z.coerce.number().int().positive().default(20),
  cursor: z.string().optional(),
});

export type CreateFormInput = z.infer<typeof createFormSchema>;
export type DraftInput = z.infer<typeof draftSchema>;
export type UpdateFormInput = z.infer<typeof updateFormSchema>;
export type ListFormsQuery = z.infer<typeof listFormsSchema>;
