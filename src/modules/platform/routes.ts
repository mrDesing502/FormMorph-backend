import { Router } from 'express';
import { requireAuth } from '../../shared/middlewares/auth.js';
import { ipEmailKey, rateLimit } from '../../shared/middlewares/rate-limit.js';
import {
  approve,
  listPlatformOrgs,
  ownerInvite,
  platformLogin,
  platformStats,
  reactivate,
  reject,
  suspend,
  updateLimits,
} from './controller.js';

const MINUTE_MS = 60 * 1000;
/** Factoría: cada app tiene su propio contador de rate limit. */
export function platformRouter(): Router {
  const router = Router();
  router.post(
    '/auth/login',
    // Solo por IP (spraying) y por IP+email (fuerza bruta).
    rateLimit({ name: 'platform-login-ip', windowMs: MINUTE_MS, max: 20 }),
    rateLimit({ name: 'platform-login-ip-email', windowMs: MINUTE_MS, max: 5, key: ipEmailKey }),
    platformLogin,
  );

  const orgs = Router();
  orgs.use(requireAuth('platform'));
  orgs.get('/', listPlatformOrgs);
  orgs.post('/:id/approve', approve);
  orgs.post('/:id/owner-invite', ownerInvite);
  orgs.post('/:id/reject', reject);
  orgs.post('/:id/suspend', suspend);
  orgs.post('/:id/reactivate', reactivate);
  orgs.patch('/:id/limits', updateLimits);
  router.use('/orgs', orgs);
  router.get('/stats', requireAuth('platform'), platformStats);

  return router;
}
