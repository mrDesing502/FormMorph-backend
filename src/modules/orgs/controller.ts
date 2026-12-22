import type { RequestHandler } from 'express';
import { unauthorized } from '../../shared/errors.js';
import { orgRequestSchema, orgSettingsSchema } from './schemas.js';
import { getOrgView, requestOrg, updateSettings } from './service.js';

export const createOrgRequest: RequestHandler = async (req, res) => {
  const input = orgRequestSchema.parse(req.body ?? {});
  res.status(201).json(await requestOrg(input));
};

export const getCurrentOrg: RequestHandler = async (req, res) => {
  const { orgId } = req.ctx ?? {};
  if (!orgId) throw unauthorized();
  res.json(await getOrgView(orgId));
};

export const patchOrgSettings: RequestHandler = async (req, res) => {
  const { orgId, userId } = req.ctx ?? {};
  if (!orgId || !userId) throw unauthorized();
  const input = orgSettingsSchema.parse(req.body ?? {});
  res.json(await updateSettings(orgId, userId, input));
};
