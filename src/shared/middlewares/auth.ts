import type { RequestHandler } from 'express';
import { verifyAccessToken } from '../auth/jwt.js';
import type { RequestContext, Role, TokenKind } from '../context.js';
import { forbidden, unauthorized } from '../errors.js';

const BEARER = /^Bearer +(\S+)$/i;

export function requireAuth(kind: TokenKind): RequestHandler {
  return async (req, _res, next) => {
    const token = BEARER.exec(req.headers.authorization ?? '')?.[1];
    if (!token) throw unauthorized();

    const payload = await verifyAccessToken(token);
    if (payload.kind !== kind) throw unauthorized();

    const ctx: RequestContext = { userId: payload.sub, kind: payload.kind };
    if (payload.kind === 'org') {
      ctx.orgId = payload.orgId;
      ctx.role = payload.role;
    }
    req.ctx = ctx;
    next();
  };
}

/** Va siempre después de `requireAuth`. */
export function requireRole(...roles: Role[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.ctx) throw unauthorized();
    if (!req.ctx.role || !roles.includes(req.ctx.role)) throw forbidden();
    next();
  };
}
