import { Router } from 'express';
import { ipEmailKey, rateLimit } from '../../shared/middlewares/rate-limit.js';
import { accept, orgLogin, view } from './controller.js';

const MINUTE_MS = 60 * 1000;

/** Factoría: cada app tiene su propio contador de rate limit. */
export function authRouter(): Router {
  const router = Router();
  // Por IP+email (fuerza bruta) y solo por IP (spraying: rotar el email).
  const limit = (name: string) => [
    rateLimit({ name: `${name}-ip`, windowMs: MINUTE_MS, max: 20 }),
    rateLimit({ name: `${name}-ip-email`, windowMs: MINUTE_MS, max: 5, key: ipEmailKey }),
  ];
  router.post('/auth/login', limit('org-login'), orgLogin);
  router.get(
    '/invites/:token',
    rateLimit({ name: 'invite-view-ip', windowMs: MINUTE_MS, max: 20 }),
    view,
  );
  // También comprueba contraseñas (cuentas existentes), así que lleva el mismo límite.
  router.post('/invites/:token/accept', limit('invite-accept'), accept);
  return router;
}
