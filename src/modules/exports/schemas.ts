import { z } from 'zod';

export const exportContactsSchema = z.strictObject({
  // Se valida aparte con `parseSegment` (400 `INVALID_SEGMENT`).
  segment: z.unknown().optional(),
  version: z.number().int().positive().optional(),
});
