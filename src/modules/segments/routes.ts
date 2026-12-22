import { Router } from 'express';
import { requireAuth, requireRole } from '../../shared/middlewares/auth.js';
import { getSegments, postPreview, postSegment } from './controller.js';

export function segmentsRouter(): Router {
  const router = Router();
  // Auth por ruta: este router se monta en `/v1` y no debe afectar al resto.
  const auth = requireAuth('org');
  const reader = requireRole('owner', 'editor', 'viewer');
  router.post('/segments', auth, requireRole('owner', 'editor'), postSegment);
  router.get('/segments', auth, reader, getSegments);
  router.post('/forms/:id/segments/preview', auth, reader, postPreview);
  return router;
}
