import { Router } from 'express';
import { rateLimit } from '../../shared/middlewares/rate-limit.js';
import { getFormBySlug, postResponse } from './controller.js';

export function publicRouter(): Router {
  const router = Router();
  const submitLimit = rateLimit({ name: 'public-submit', windowMs: 60_000, max: 10 });
  router.get('/forms/:slug', getFormBySlug);
  router.post('/forms/:slug/responses', submitLimit, postResponse);
  return router;
}
