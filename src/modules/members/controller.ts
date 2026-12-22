import type { Request, RequestHandler } from 'express';
import { z } from 'zod';
import { unauthorized } from '../../shared/errors.js';
import { createMemberInviteSchema, listMembersSchema } from './schemas.js';
import { getMembers, inviteMember, removeMember } from './service.js';

const paramsSchema = z.object({ userId: z.string() });

function context(req: Request): { orgId: string; userId: string } {
  if (!req.ctx?.orgId) throw unauthorized();
  return { orgId: req.ctx.orgId, userId: req.ctx.userId };
}

export const createMemberInvite: RequestHandler = async (req, res) => {
  const { orgId, userId } = context(req);
  const input = createMemberInviteSchema.parse(req.body ?? {});
  res.status(201).json(await inviteMember(orgId, userId, input));
};

export const listMembers: RequestHandler = async (req, res) => {
  const { orgId } = context(req);
  res.json(await getMembers(orgId, listMembersSchema.parse(req.query)));
};

export const deleteMember: RequestHandler = async (req, res) => {
  const { orgId, userId } = context(req);
  await removeMember(orgId, userId, paramsSchema.parse(req.params).userId);
  res.status(204).end();
};
