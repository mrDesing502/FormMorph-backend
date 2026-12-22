import type { RequestHandler } from 'express';
import { resolveApiKey } from '../../modules/apikeys/service.js';
import type { Scope } from '../../modules/apikeys/schemas.js';
import type { RequestContext } from '../context.js';
import { forbidden, unauthorized } from '../errors.js';

const BEARER = /^Bearer +(fm_\S+)$/i;

/** Autenticación por API key (MCP). Las rutas REST usan `requireAuth`, que no las acepta. */
export function requireApiKey(): RequestHandler {
  return async (req, _res, next) => {
    const key = BEARER.exec(req.headers.authorization ?? '')?.[1];
    if (!key) throw unauthorized();
    req.ctx = await resolveApiKey(key);
    next();
  };
}

export const hasScope = (ctx: RequestContext, scope: Scope): boolean =>
  ctx.scopes?.includes(scope) ?? false;

export function requireScope(ctx: RequestContext, scope: Scope): void {
  if (!hasScope(ctx, scope)) {
    throw forbidden(`La API key no tiene el scope ${scope}`, 'FORBIDDEN_SCOPE');
  }
}
