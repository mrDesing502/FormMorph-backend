import { Router } from 'express';
import { rateLimit } from '../../shared/middlewares/rate-limit.js';
import { createOrgRequest } from './controller.js';

const HOUR_MS = 60 * 60 * 1000;

/** Factoría: cada app tiene su propio contador de rate limit. */
export function orgsRouter(): Router {
  const router = Router();
  router.post('/org-requests', rateLimit({ windowMs: HOUR_MS, max: 5 }), createOrgRequest);
  return router;
}
