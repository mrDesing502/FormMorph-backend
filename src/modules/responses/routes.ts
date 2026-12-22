import { Router } from 'express';
import { requireAuth, requireRole } from '../../shared/middlewares/auth.js';
import { requireCronSecret } from '../../shared/middlewares/cron.js';
import { getFormResponses, getPurge, getResponseById, postErase } from './controller.js';

export function responsesRouter(): Router {
  const router = Router();
  // Auth por ruta: este router se monta en `/v1` y no debe afectar al resto.
  const auth = requireAuth('org');
  const reader = requireRole('owner', 'editor', 'viewer');
  router.get('/forms/:id/responses', auth, reader, getFormResponses);
  router.get('/responses/:id', auth, reader, getResponseById);
  router.post('/responses/erase', auth, requireRole('owner'), postErase);
  return router;
}

export function cronRouter(): Router {
  const router = Router();
  router.get('/purge', requireCronSecret, getPurge);
  return router;
}
