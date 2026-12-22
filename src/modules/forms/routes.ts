import { Router } from 'express';
import { requireAuth, requireRole } from '../../shared/middlewares/auth.js';
import {
  getFormById,
  getForms,
  patchFormById,
  postArchive,
  postForm,
  putDraft,
} from './controller.js';

export function formsRouter(): Router {
  const router = Router();
  router.use(requireAuth('org'));
  const reader = requireRole('owner', 'editor', 'viewer');
  const writer = requireRole('owner', 'editor');
  router.post('/', writer, postForm);
  router.get('/', reader, getForms);
  router.get('/:id', reader, getFormById);
  router.put('/:id/draft', writer, putDraft);
  router.patch('/:id', writer, patchFormById);
  router.post('/:id/archive', writer, postArchive);
  return router;
}
