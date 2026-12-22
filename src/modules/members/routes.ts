import { Router } from 'express';
import { requireAuth, requireRole } from '../../shared/middlewares/auth.js';
import { createMemberInvite, deleteMember, listMembers } from './controller.js';

export function membersRouter(): Router {
  const router = Router();
  router.use(requireAuth('org'));
  router.get('/', requireRole('owner', 'editor', 'viewer'), listMembers);
  router.post('/invites', requireRole('owner'), createMemberInvite);
  router.delete('/:userId', requireRole('owner'), deleteMember);
  return router;
}
