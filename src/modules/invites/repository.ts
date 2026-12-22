import { ObjectId, type WithId } from 'mongodb';
import type { Role } from '../../shared/context.js';
import { getDb } from '../../shared/db.js';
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

export async function insertInvite(orgId: OrgId, invite: Omit<Invite, 'orgId'>): Promise<string> {
  const { _id } = await invites.insertOne(orgId, invite);
  return _id.toHexString();
}

/** Borra las invitaciones de `role` sin usar de la org, salvo `keepId`. */
export async function deleteUnusedInvites(
  orgId: OrgId,
  role: Role,
  keepId?: string,
): Promise<void> {
  await invites.deleteMany(orgId, {
    role,
    usedAt: null,
    ...(keepId === undefined ? {} : { _id: { $ne: new ObjectId(keepId) } }),
  });
}

// Por hash de token no se conoce aún la org: el token es la credencial y de él sale el `orgId`.
async function collection() {
  return (await getDb()).collection<Invite>('invites');
}

export async function findInviteByHash(tokenHash: string): Promise<WithId<Invite> | null> {
  return (await collection()).findOne({ tokenHash });
}

/** Atómico: `false` si ya estaba usada o venció. */
export async function markInviteUsed(tokenHash: string, now: Date): Promise<boolean> {
  const found = await (await collection()).findOneAndUpdate(
    { tokenHash, usedAt: null, expiresAt: { $gt: now } },
    { $set: { usedAt: now } },
  );
  return found !== null;
}

export async function unmarkInviteUsed(tokenHash: string): Promise<void> {
  await (await collection()).updateOne({ tokenHash }, { $set: { usedAt: null } });
}
