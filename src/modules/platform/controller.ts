import type { Request, RequestHandler } from 'express';
import { z } from 'zod';
import { unauthorized } from '../../shared/errors.js';
import { limitsSchema, listOrgsSchema, loginSchema, rejectSchema } from './schemas.js';
import {
  approveOrg,
  getOrgs,
  login,
  reactivateOrg,
  rejectOrg,
  renewOwnerInvite,
  setOrgLimits,
  suspendOrg,
} from './service.js';
import { getPlatformStats } from './stats.service.js';

const paramsSchema = z.object({ id: z.string() });

function actor(req: Request): string {
  if (!req.ctx) throw unauthorized();
  return req.ctx.userId;
}

const orgId = (req: Request) => paramsSchema.parse(req.params).id;

export const platformLogin: RequestHandler = async (req, res) => {
  res.json(await login(loginSchema.parse(req.body ?? {})));
};

export const listPlatformOrgs: RequestHandler = async (req, res) => {
  res.json(await getOrgs(listOrgsSchema.parse(req.query)));
};

export const platformStats: RequestHandler = async (_req, res) => {
  res.json(await getPlatformStats());
};

export const approve: RequestHandler = async (req, res) => {
  res.json(await approveOrg(actor(req), orgId(req)));
};

export const ownerInvite: RequestHandler = async (req, res) => {
  res.status(201).json(await renewOwnerInvite(actor(req), orgId(req)));
};

export const reject: RequestHandler = async (req, res) => {
  const { reason } = rejectSchema.parse(req.body ?? {});
  res.json(await rejectOrg(actor(req), orgId(req), reason));
};

export const suspend: RequestHandler = async (req, res) => {
  res.json(await suspendOrg(actor(req), orgId(req)));
};

export const reactivate: RequestHandler = async (req, res) => {
  res.json(await reactivateOrg(actor(req), orgId(req)));
};

export const updateLimits: RequestHandler = async (req, res) => {
  const limits = limitsSchema.parse(req.body ?? {});
  res.json(await setOrgLimits(actor(req), orgId(req), limits));
};
