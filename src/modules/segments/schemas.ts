import { z } from 'zod';

// `segment` se valida aparte con `parseSegment` (400 `INVALID_SEGMENT`).

export const createSegmentSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  formId: z.string(),
  segment: z.unknown(),
});

export const listSegmentsSchema = z.object({
  formId: z.string().optional(),
  limit: z.coerce.number().int().positive().default(20),
  cursor: z.string().optional(),
});

export const previewSchema = z.strictObject({
  segment: z.unknown(),
  version: z.number().int().positive().optional(),
});

export type ListSegmentsQuery = z.infer<typeof listSegmentsSchema>;
