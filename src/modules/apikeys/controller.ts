import type { Request, RequestHandler } from 'express';
import { z } from 'zod';
import { unauthorized } from '../../shared/errors.js';
import { createApiKeySchema, listApiKeysSchema } from './schemas.js';
import { createApiKey, listApiKeys, revokeApiKey } from './service.js';

const paramsSchema = z.object({ id: z.string() });

/** El tipo de token ya lo fijó `requireAuth` en las rutas. */
function session(req: Request) {
  const { kind, orgId, userId } = req.ctx ?? {};
  if (!userId) throw unauthorized();
  if (kind === 'platform') return { userId, owner: { kind } };
  if (kind !== 'org' || !orgId) throw unauthorized();
  return { userId, owner: { kind, orgId } };
}

export const postApiKey: RequestHandler = async (req, res) => {
  const { owner, userId } = session(req);
  const input = createApiKeySchema.parse(req.body ?? {});
  res.status(201).json(await createApiKey({ ...owner, ...input, createdBy: userId }));
};

export const getApiKeys: RequestHandler = async (req, res) => {
  res.json(await listApiKeys(session(req).owner, listApiKeysSchema.parse(req.query)));
};

export const deleteApiKey: RequestHandler = async (req, res) => {
  const { owner, userId } = session(req);
  await revokeApiKey(owner, userId, paramsSchema.parse(req.params).id);
  res.status(204).end();
};
