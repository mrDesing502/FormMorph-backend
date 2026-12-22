import { Router } from 'express';
import { requireAuth, requireRole } from '../../shared/middlewares/auth.js';
import { postContactsExport } from './controller.js';

export function exportsRouter(): Router {
  const router = Router();
  // Auth por ruta: este router se monta en `/v1` y no debe afectar al resto.
  router.post(
    '/forms/:id/exports/contacts',
    requireAuth('org'),
    requireRole('owner', 'editor'),
    postContactsExport,
  );
  return router;
}
