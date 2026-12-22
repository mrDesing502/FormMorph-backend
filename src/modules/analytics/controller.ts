import type { Request, RequestHandler } from 'express';
import { z } from 'zod';
import { unauthorized } from '../../shared/errors.js';
import { compareQuerySchema, statsQuerySchema } from './schemas.js';
import { invalidSegment, parseSegment } from './segment-to-match.js';
import { compareVersions, getFormStats } from './service.js';

const paramsSchema = z.object({ id: z.string() });

function orgOf(req: Request): string {
  const orgId = req.ctx?.orgId;
  if (!orgId) throw unauthorized();
  return orgId;
}

function segmentFromQuery(raw: string) {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw invalidSegment();
  }
  return parseSegment(json);
}

export const getStats: RequestHandler = async (req, res) => {
  const { id } = paramsSchema.parse(req.params);
  const { segment, ...query } = statsQuerySchema.parse(req.query);
  const options = {
    ...query,
    segment: segment === undefined ? undefined : segmentFromQuery(segment),
  };
  res.json(await getFormStats(orgOf(req), id, options));
};

export const getComparison: RequestHandler = async (req, res) => {
  const { id } = paramsSchema.parse(req.params);
  const { fieldKey, versions } = compareQuerySchema.parse(req.query);
  res.json(await compareVersions(orgOf(req), id, fieldKey, versions));
};
