import { Router } from 'express';
import { requireAuth, requireRole } from '../../shared/middlewares/auth.js';
import { deleteApiKey, getApiKeys, postApiKey } from './controller.js';

function keyRoutes(router: Router): Router {
  router.post('/', postApiKey);
  router.get('/', getApiKeys);
  router.delete('/:id', deleteApiKey);
  return router;
}

export function apiKeysRouter(): Router {
  const router = Router();
  router.use(requireAuth('org'), requireRole('owner'));
  return keyRoutes(router);
}

export function platformApiKeysRouter(): Router {
  const router = Router();
  router.use(requireAuth('platform'));
  return keyRoutes(router);
}
