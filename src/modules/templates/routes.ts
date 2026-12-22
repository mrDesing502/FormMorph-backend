import { Router } from 'express';
import { requireAuth, requireRole } from '../../shared/middlewares/auth.js';
import {
  deleteTemplateById,
  getTemplates,
  postClone,
  postTemplate,
  putTemplate,
} from './controller.js';

/** Rutas de organización: listar y clonar. */
export function templatesRouter(): Router {
  const router = Router();
  router.use(requireAuth('org'));
  router.get('/', requireRole('owner', 'editor', 'viewer'), getTemplates);
  router.post('/:id/clone', requireRole('owner', 'editor'), postClone);
  return router;
}

/** Rutas de superadmin: administrar las plantillas globales. */
export function platformTemplatesRouter(): Router {
  const router = Router();
  router.use(requireAuth('platform'));
  router.get('/', getTemplates);
  router.post('/', postTemplate);
  router.put('/:id', putTemplate);
  router.delete('/:id', deleteTemplateById);
  return router;
}
