import { createHash, randomBytes } from 'node:crypto';
import { env } from '../../config/env.js';
import type { Role } from '../../shared/context.js';
import type { OrgId } from '../../shared/repository/tenant-repository.js';
import {
  deleteUnusedInvites,
  findInviteByHash,
  insertInvite,
  markInviteUsed,
  unmarkInviteUsed,
} from './repository.js';

const TOKEN_BYTES = 32;
const TTL_MS = 72 * 60 * 60 * 1000;

/** En la base solo se guarda el hash; el token en claro va únicamente en el link. */
export const hashInviteToken = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

export async function createInvite(
  orgId: OrgId,
  role: Role,
  createdBy: string,
): Promise<{ id: string; url: string; expiresAt: Date }> {
  const token = randomBytes(TOKEN_BYTES).toString('base64url');
  const createdAt = new Date();
  const expiresAt = new Date(createdAt.getTime() + TTL_MS);
  const id = await insertInvite(orgId, {
    role,
    tokenHash: hashInviteToken(token),
    createdBy,
    createdAt,
    expiresAt,
    usedAt: null,
  });
  return { id, url: `${env.APP_URL}/invites/${token}`, expiresAt };
}

/** Deja sin efecto las invitaciones de owner sin usar, salvo `keepId`. */
export const revokeOwnerInvites = (orgId: OrgId, keepId?: string) =>
  deleteUnusedInvites(orgId, 'owner', keepId);

export const findInvite = (token: string) => findInviteByHash(hashInviteToken(token));

export const claimInvite = (token: string) => markInviteUsed(hashInviteToken(token), new Date());

/** Solo para deshacer una activación que falló a medias. */
export const releaseInvite = (token: string) => unmarkInviteUsed(hashInviteToken(token));
