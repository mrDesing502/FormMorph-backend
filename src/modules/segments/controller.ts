import type { Request, RequestHandler } from 'express';
import { z } from 'zod';
import { unauthorized } from '../../shared/errors.js';
import { parseSegment } from '../analytics/segment-to-match.js';
import { createSegmentSchema, listSegmentsSchema, previewSchema } from './schemas.js';
import { createSegment, listSegments, previewSegment } from './service.js';

const paramsSchema = z.object({ id: z.string() });

function session(req: Request) {
  const { orgId, userId } = req.ctx ?? {};
  if (!orgId || !userId) throw unauthorized();
  return { orgId, userId };
}

export const postSegment: RequestHandler = async (req, res) => {
  const { orgId, userId } = session(req);
  const { segment, ...input } = createSegmentSchema.parse(req.body ?? {});
  const saved = await createSegment(orgId, userId, { ...input, segment: parseSegment(segment) });
  res.status(201).json(saved);
};

export const getSegments: RequestHandler = async (req, res) => {
  res.json(await listSegments(session(req).orgId, listSegmentsSchema.parse(req.query)));
};

export const postPreview: RequestHandler = async (req, res) => {
  const { id } = paramsSchema.parse(req.params);
  const { segment, version } = previewSchema.parse(req.body ?? {});
  res.json(await previewSegment(session(req).orgId, id, parseSegment(segment), version));
};
