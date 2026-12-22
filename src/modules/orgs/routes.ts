import { Router } from 'express';
import { requireAuth, requireRole } from '../../shared/middlewares/auth.js';
import { rateLimit } from '../../shared/middlewares/rate-limit.js';
import { createOrgRequest, getCurrentOrg, patchOrgSettings } from './controller.js';

const HOUR_MS = 60 * 60 * 1000;

/** Factoría: cada app tiene su propio contador de rate limit. */
export function orgsRouter(): Router {
  const router = Router();
  router.post('/org-requests', rateLimit({ name: 'org-requests', windowMs: HOUR_MS, max: 5 }), createOrgRequest);
  router.get('/org', requireAuth('org'), requireRole('owner', 'editor', 'viewer'), getCurrentOrg);
  router.patch('/org/settings', requireAuth('org'), requireRole('owner'), patchOrgSettings);
  return router;
}
