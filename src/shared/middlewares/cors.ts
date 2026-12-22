import cors from 'cors';
import type { RequestHandler } from 'express';
import { env } from '../../config/env.js';

const PUBLIC_PATH = /^\/v1\/public(\/|$)/i;

/** Formularios embebibles en cualquier sitio: abierto y sin credenciales. */
export function publicCors(): RequestHandler {
  return cors({ origin: '*' });
}

/**
 * Solo los orígenes de `CORS_ORIGINS`. Se monta en `/v1` y `/mcp`; deja pasar `/v1/public`
 * para no pisar las cabeceras de `publicCors()`.
 */
export function restrictedCors(): RequestHandler {
  const restricted = cors({ origin: env.CORS_ORIGINS });
  return (req, res, next) => {
    if (PUBLIC_PATH.test(req.baseUrl + req.path)) {
      next();
      return;
    }
    restricted(req, res, next);
  };
}
