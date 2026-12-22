import { z } from 'zod';

// El owner solo se crea al aprobar la organización.
export const createMemberInviteSchema = z.object({ role: z.enum(['editor', 'viewer']) });

export const listMembersSchema = z.object({
  limit: z.coerce.number().int().positive().default(20),
  cursor: z.string().optional(),
});

export type CreateMemberInviteInput = z.infer<typeof createMemberInviteSchema>;
export type ListMembersQuery = z.infer<typeof listMembersSchema>;
