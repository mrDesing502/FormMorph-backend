import type { ObjectId } from 'mongodb';
import { signAccessToken } from '../../shared/auth/jwt.js';
import type { Role } from '../../shared/context.js';
import { hashPassword, verifyPassword } from '../../shared/crypto/password.js';
import { isDuplicateKeyError } from '../../shared/db.js';
import { AppError, badRequest, gone, unauthorized } from '../../shared/errors.js';
import { recordAudit } from '../audit/service.js';
import {
  claimInvite,
  findInvite,
  releaseInvite,
  revokeOwnerInvites,
} from '../invites/service.js';
import { addMembership, getMembership, getUserMemberships } from '../members/service.js';
import { assertOrgActive, getOrgNames } from '../orgs/service.js';
import { findUserByEmail, insertUser } from './repository.js';
import type { AcceptInviteInput, LoginInput } from './schemas.js';

const invalidCredentials = () => unauthorized('Credenciales inválidas', 'INVALID_CREDENTIALS');
const alreadyMember = () =>
  new AppError(409, 'ALREADY_MEMBER', 'Ya perteneces a esta organización');
const invalidInvite = () => gone('La invitación no es válida o ya se usó', 'INVITE_INVALID');

/** Comprobación común a ver y aceptar una invitación; el orden de los chequeos importa. */
async function requireUsableInvite(token: string) {
  const invite = await findInvite(token);
  if (!invite || invite.usedAt) throw invalidInvite();
  if (invite.expiresAt <= new Date()) {
    throw gone('La invitación venció', 'INVITE_EXPIRED');
  }
  await assertOrgActive(invite.orgId);
  return invite;
}

/** Solo lectura: no consume la invitación. */
export async function viewInvite(
  token: string,
): Promise<{ orgName: string; role: Role; expiresAt: Date }> {
  const { orgId, role, expiresAt } = await requireUsableInvite(token);
  const [org] = await getOrgNames([orgId]);
  return { orgName: org?.name ?? '', role, expiresAt };
}

export async function acceptInvite(
  token: string,
  { name, email, password }: AcceptInviteInput,
): Promise<{ userId: string }> {
  const { orgId, role } = await requireUsableInvite(token);

  // Cuenta existente: solo se une a la org quien demuestre conocer su contraseña.
  const existing = await findUserByEmail(email);
  if (existing) {
    if (!(await verifyPassword(password, existing.passwordHash))) throw invalidCredentials();
    if (await getMembership(orgId, existing._id)) {
      throw alreadyMember();
    }
  }
  const passwordHash = existing ? undefined : await hashPassword(password);

  // Toma atómica: de dos aceptaciones simultáneas solo una pasa de aquí.
  if (!(await claimInvite(token))) throw invalidInvite();

  let userId: ObjectId | undefined;
  try {
    userId =
      existing?._id ??
      (await insertUser({ name, email, passwordHash: passwordHash ?? '', createdAt: new Date() }));
    await addMembership(orgId, userId, role);
  } catch (error) {
    await releaseInvite(token);
    if (!isDuplicateKeyError(error)) throw error;
    // Carrera: sin `userId`, chocó el email; con él, la membresía.
    if (userId) throw alreadyMember();
    throw new AppError(409, 'ACCOUNT_CONFLICT', 'La cuenta se creó a la vez; reintenta');
  }

  // Con owner ya creado, ninguna otra invitación de owner (p. ej. una regenerada a la vez) sirve.
  if (role === 'owner') await revokeOwnerInvites(orgId);

  const id = userId.toHexString();
  await recordAudit(orgId, {
    actorId: id,
    actorKind: 'org',
    action: 'invite.accept',
    resourceType: 'user',
    resourceId: id,
  });
  return { userId: id };
}

// Para que un email inexistente tarde lo mismo que uno real.
let dummyHash: Promise<string> | undefined;

export async function login({ email, password, orgId }: LoginInput): Promise<{ token: string }> {
  const user = await findUserByEmail(email);
  dummyHash ??= hashPassword('dummy-password');
  const passwordOk = await verifyPassword(password, user?.passwordHash ?? (await dummyHash));
  if (!user || !passwordOk) throw invalidCredentials();

  const all = await getUserMemberships(user._id);
  const matching = orgId ? all.filter((m) => m.orgId.toHexString() === orgId.toLowerCase()) : all;
  const [membership, ...others] = matching;
  if (!membership) throw invalidCredentials();
  if (others.length > 0) {
    // Solo llega aquí quien ya probó la contraseña.
    const orgs = await getOrgNames(matching.map((m) => m.orgId));
    const orgIds = orgs.map((org) => org.id);
    throw badRequest('Indica la organización', { orgIds, orgs }, 'ORG_REQUIRED');
  }

  await assertOrgActive(membership.orgId);
  const accessToken = await signAccessToken({
    sub: user._id.toHexString(),
    kind: 'org',
    orgId: membership.orgId.toHexString(),
    role: membership.role,
  });
  return { token: accessToken };
}
