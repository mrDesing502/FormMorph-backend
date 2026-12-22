import type { ObjectId } from 'mongodb';
import type { Role } from '../../shared/context.js';
import { TenantRepository, type OrgId } from '../../shared/repository/tenant-repository.js';

export interface Invite {
  orgId: ObjectId;
  role: Role;
  tokenHash: string;
  createdBy: string;
  createdAt: Date;
  expiresAt: Date;
  usedAt: Date | null;
}

const invites = new TenantRepository<Invite>('invites');

export async function insertInvite(orgId: OrgId, invite: Omit<Invite, 'orgId'>): Promise<void> {
  await invites.insertOne(orgId, invite);
}
