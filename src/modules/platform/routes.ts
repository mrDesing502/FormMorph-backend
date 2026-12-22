import { Router, type Request } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../shared/middlewares/auth.js';
import { rateLimit } from '../../shared/middlewares/rate-limit.js';
import {
  approve,
  listPlatformOrgs,
  platformLogin,
  reactivate,
  reject,
  suspend,
  updateLimits,
} from './controller.js';

const MINUTE_MS = 60 * 1000;
const emailBodySchema = z.object({ email: z.string() });

function loginKey(req: Request): string {
  const body = emailBodySchema.safeParse(req.body);
  const email = body.success ? body.data.email.trim().toLowerCase().slice(0, 254) : '';
  return `${req.ip ?? 'unknown'}|${email}`;
}

/** Factoría: cada app tiene su propio contador de rate limit. */
export function platformRouter(): Router {
  const router = Router();
  router.post(
    '/auth/login',
    rateLimit({ windowMs: MINUTE_MS, max: 5, key: loginKey }),
    platformLogin,
  );

  const orgs = Router();
  orgs.use(requireAuth('platform'));
  orgs.get('/', listPlatformOrgs);
  orgs.post('/:id/approve', approve);
  orgs.post('/:id/reject', reject);
  orgs.post('/:id/suspend', suspend);
  orgs.post('/:id/reactivate', reactivate);
  orgs.patch('/:id/limits', updateLimits);
  router.use('/orgs', orgs);

  return router;
}
