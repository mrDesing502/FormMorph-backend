import { Router } from 'express';
import { ipEmailKey, rateLimit } from '../../shared/middlewares/rate-limit.js';
import { accept, orgLogin } from './controller.js';

const MINUTE_MS = 60 * 1000;

/** Factoría: cada app tiene su propio contador de rate limit. */
export function authRouter(): Router {
  const router = Router();
  const limit = () => rateLimit({ windowMs: MINUTE_MS, max: 5, key: ipEmailKey });
  router.post('/auth/login', limit(), orgLogin);
  // También comprueba contraseñas (cuentas existentes), así que lleva el mismo límite.
  router.post('/invites/:token/accept', limit(), accept);
  return router;
}
