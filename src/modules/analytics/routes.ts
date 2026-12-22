import { Router } from 'express';
import { requireAuth, requireRole } from '../../shared/middlewares/auth.js';
import { getComparison, getStats } from './controller.js';

export function analyticsRouter(): Router {
  const router = Router();
  // Auth por ruta: este router se monta en `/v1` y no debe afectar al resto.
  const auth = requireAuth('org');
  const reader = requireRole('owner', 'editor', 'viewer');
  router.get('/forms/:id/stats', auth, reader, getStats);
  router.get('/forms/:id/stats/compare', auth, reader, getComparison);
  return router;
}
