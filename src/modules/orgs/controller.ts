import type { RequestHandler } from 'express';
import { unauthorized } from '../../shared/errors.js';
import { orgRequestSchema, orgSettingsSchema } from './schemas.js';
import { requestOrg, updateSettings } from './service.js';

export const createOrgRequest: RequestHandler = async (req, res) => {
  const input = orgRequestSchema.parse(req.body ?? {});
  res.status(201).json(await requestOrg(input));
};

export const patchOrgSettings: RequestHandler = async (req, res) => {
  const { orgId, userId } = req.ctx ?? {};
  if (!orgId || !userId) throw unauthorized();
  const input = orgSettingsSchema.parse(req.body ?? {});
  res.json(await updateSettings(orgId, userId, input));
};
