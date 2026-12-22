import { z } from 'zod';
import { createFormSchema, draftSchema } from '../forms/schemas.js';

const industry = z.string().trim().min(2).max(80);

// Título, campos y settings se validan igual que en un formulario.
export const templateSchema = z.strictObject({
  title: createFormSchema.shape.title,
  industry,
  description: z.string().trim().min(1).max(2000).optional(),
  fields: draftSchema.shape.fields.min(1),
  settings: draftSchema.shape.settings,
});

export const listTemplatesSchema = z.object({
  industry: industry.optional(),
  limit: z.coerce.number().int().positive().default(20),
  cursor: z.string().optional(),
});

export type TemplateInput = z.infer<typeof templateSchema>;
export type ListTemplatesQuery = z.infer<typeof listTemplatesSchema>;
