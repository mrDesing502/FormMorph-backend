import { z } from 'zod';

export const slugParamsSchema = z.object({ slug: z.string() });

export const submitSchema = z.strictObject({
  version: z.number().int().positive(),
  answers: z.record(z.string(), z.unknown()),
  consent: z.strictObject({ given: z.boolean(), marketing: z.boolean().default(false) }).optional(),
  // Honeypot: cualquier cosa que ponga un bot se acepta aquí y se descarta en el service.
  website: z.unknown().optional(),
});

export type SubmitInput = z.infer<typeof submitSchema>;
