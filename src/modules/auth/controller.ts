import type { RequestHandler } from 'express';
import { z } from 'zod';
import { acceptInviteSchema, loginSchema } from './schemas.js';
import { acceptInvite, login, viewInvite } from './service.js';

const paramsSchema = z.object({ token: z.string() });

export const accept: RequestHandler = async (req, res) => {
  const { token } = paramsSchema.parse(req.params);
  res.status(201).json(await acceptInvite(token, acceptInviteSchema.parse(req.body ?? {})));
};

export const view: RequestHandler = async (req, res) => {
  const { token } = paramsSchema.parse(req.params);
  res.set('Cache-Control', 'no-store');
  res.json(await viewInvite(token));
};

export const orgLogin: RequestHandler = async (req, res) => {
  res.json(await login(loginSchema.parse(req.body ?? {})));
};
