import type { Request, RequestHandler } from 'express';
import { z } from 'zod';
import { unauthorized } from '../../shared/errors.js';
import { eraseSchema, listResponsesSchema, revealSchema } from './schemas.js';
import { eraseResponses, getResponse, listResponses, purgeExpired } from './service.js';

const paramsSchema = z.object({ id: z.string() });

function session(req: Request) {
  const { orgId, userId, role } = req.ctx ?? {};
  if (!orgId || !userId || !role) throw unauthorized();
  return { orgId, userId, role };
}

export const getFormResponses: RequestHandler = async (req, res) => {
  const { id } = paramsSchema.parse(req.params);
  res.json(await listResponses(session(req).orgId, id, listResponsesSchema.parse(req.query)));
};

export const getResponseById: RequestHandler = async (req, res) => {
  const { orgId, userId, role } = session(req);
  const { id } = paramsSchema.parse(req.params);
  const { reveal } = revealSchema.parse(req.query);
  res.set('Cache-Control', 'no-store');
  res.json(await getResponse(orgId, { userId, role }, id, reveal === 'true'));
};

export const postErase: RequestHandler = async (req, res) => {
  const { orgId, userId } = session(req);
  const input = eraseSchema.parse(req.body ?? {});
  res.json(await eraseResponses(orgId, userId, input));
};

export const getPurge: RequestHandler = async (_req, res) => {
  res.json(await purgeExpired(new Date()));
};
