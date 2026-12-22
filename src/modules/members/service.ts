import { ObjectId, type WithId } from 'mongodb';
import type { Role } from '../../shared/context.js';
import { AppError, forbidden, notFound } from '../../shared/errors.js';
import type { OrgId } from '../../shared/repository/tenant-repository.js';
import { recordAudit } from '../audit/service.js';
import { findUserProfiles } from '../auth/repository.js';
import { createInvite } from '../invites/service.js';
import { assertOrgActive } from '../orgs/service.js';
import {
  countOwners,
  deleteMembership,
  findMembership,
  findMembershipsByUser,
  insertMembership,
  pageMemberships,
  type Membership,
} from './repository.js';
import type { CreateMemberInviteInput, ListMembersQuery } from './schemas.js';

const OBJECT_ID_HEX = /^[0-9a-f]{24}$/i;

export const addMembership = (orgId: OrgId, userId: ObjectId, role: Role): Promise<void> =>
  insertMembership(orgId, { userId, role, createdAt: new Date() });

export const getMembership = (orgId: OrgId, userId: ObjectId): Promise<WithId<Membership> | null> =>
  findMembership(orgId, userId);

export const getUserMemberships = (userId: ObjectId): Promise<WithId<Membership>[]> =>
  findMembershipsByUser(userId);

export const hasOwner = async (orgId: OrgId): Promise<boolean> => (await countOwners(orgId)) > 0;

/**
 * Para datos sensibles no basta el rol del JWT (dura 15 min): exige org `active` y membresía
 * vigente con uno de `roles`.
 */
export async function assertCurrentAccess(
  orgId: string,
  userId: string,
  roles: readonly Role[],
): Promise<void> {
  await assertOrgActive(new ObjectId(orgId));
  const membership = OBJECT_ID_HEX.test(userId)
    ? await findMembership(orgId, new ObjectId(userId))
    : null;
  if (!membership) {
    throw new AppError(403, 'MEMBERSHIP_REVOKED', 'Ya no perteneces a esta organización');
  }
  if (!roles.includes(membership.role)) throw forbidden();
}

// El JWT dura 15 min: un owner ya eliminado no debe poder seguir cambiando miembros.
export async function assertStillOwner(orgId: OrgId, userId: string): Promise<void> {
  const membership = OBJECT_ID_HEX.test(userId)
    ? await findMembership(orgId, new ObjectId(userId))
    : null;
  if (membership?.role !== 'owner') throw forbidden();
}

export async function inviteMember(
  orgId: string,
  actorId: string,
  { role }: CreateMemberInviteInput,
): Promise<{ url: string; expiresAt: Date }> {
  await assertStillOwner(orgId, actorId);
  const { id, url, expiresAt } = await createInvite(orgId, role, actorId);
  await recordAudit(orgId, {
    actorId,
    actorKind: 'org',
    action: 'invite.create',
    resourceType: 'invite',
    resourceId: id,
  });
  return { url, expiresAt };
}

export async function getMembers(orgId: string, query: ListMembersQuery) {
  const page = await pageMemberships(orgId, query);
  const users = await findUserProfiles(page.items.map((item) => item.userId));
  const byId = new Map(users.map((user) => [user._id.toHexString(), user]));
  const items = page.items.map(({ userId, role, createdAt }) => {
    const id = userId.toHexString();
    const user = byId.get(id);
    return { userId: id, name: user?.name ?? '', email: user?.email ?? '', role, createdAt };
  });
  return { items, nextCursor: page.nextCursor };
}

const lastOwner = () =>
  new AppError(409, 'LAST_OWNER', 'La organización necesita al menos un owner');

export async function removeMember(orgId: string, actorId: string, userId: string): Promise<void> {
  await assertStillOwner(orgId, actorId);
  const memberNotFound = () => notFound('Miembro no encontrado');
  if (!OBJECT_ID_HEX.test(userId)) throw memberNotFound();
  const id = new ObjectId(userId);
  const target = await findMembership(orgId, id);
  if (!target) throw memberNotFound();

  const isOwner = target.role === 'owner';
  if (isOwner && (await countOwners(orgId)) <= 1) throw lastOwner();
  await deleteMembership(orgId, id);
  // Dos borrados simultáneos de owners podrían pasar ambos el conteo: se deshace.
  if (isOwner && (await countOwners(orgId)) === 0) {
    await insertMembership(orgId, target);
    throw lastOwner();
  }

  await recordAudit(orgId, {
    actorId,
    actorKind: 'org',
    action: 'member.remove',
    resourceType: 'user',
    resourceId: id.toHexString(),
  });
}
