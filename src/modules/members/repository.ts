import type { ObjectId, WithId } from 'mongodb';
import type { Role } from '../../shared/context.js';
import { getDb } from '../../shared/db.js';
import {
  TenantRepository,
  type OrgId,
  type Page,
  type PageParams,
} from '../../shared/repository/tenant-repository.js';

export interface Membership {
  orgId: ObjectId;
  userId: ObjectId;
  role: Role;
  createdAt: Date;
}

const memberships = new TenantRepository<Membership>('memberships');

export async function insertMembership(
  orgId: OrgId,
  membership: Omit<Membership, 'orgId'>,
): Promise<void> {
  await memberships.insertOne(orgId, membership);
}

export function findMembership(
  orgId: OrgId,
  userId: ObjectId,
): Promise<WithId<Membership> | null> {
  return memberships.findOne(orgId, { userId });
}

export async function countOwners(orgId: OrgId): Promise<number> {
  return (await memberships.find(orgId, { role: 'owner' }, { projection: { _id: 1 } })).length;
}

export async function deleteMembership(orgId: OrgId, userId: ObjectId): Promise<void> {
  await memberships.deleteMany(orgId, { userId });
}

export function pageMemberships(orgId: OrgId, page: PageParams): Promise<Page<Membership>> {
  return memberships.paginate(orgId, {}, page);
}

/** Cruza organizaciones a propósito: solo para el login, antes de saber cuál es la org. */
export async function findMembershipsByUser(userId: ObjectId): Promise<WithId<Membership>[]> {
  return (await getDb()).collection<Membership>('memberships').find({ userId }).toArray();
}
