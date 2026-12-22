import type { RequestHandler } from 'express';
import { orgRequestSchema } from './schemas.js';
import { requestOrg } from './service.js';

export const createOrgRequest: RequestHandler = async (req, res) => {
  const input = orgRequestSchema.parse(req.body ?? {});
  res.status(201).json(await requestOrg(input));
};
