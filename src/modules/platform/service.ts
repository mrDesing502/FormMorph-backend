import { ObjectId, type WithId } from 'mongodb';
import { Secret, TOTP } from 'otpauth';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { signAccessToken } from '../../shared/auth/jwt.js';
import { generateOrgDek, openWithKek, sealWithKek } from '../../shared/crypto/envelope.js';
import { hashPassword, verifyPassword } from '../../shared/crypto/password.js';
import { AppError, notFound, unauthorized } from '../../shared/errors.js';
import { recordAudit } from '../audit/service.js';
import { createInvite, revokeOwnerInvites } from '../invites/service.js';
import { hasOwner } from '../members/service.js';
import {
  findOrg,
  listOrgs,
  orgExists,
  transitionOrg,
  updateOrgLimits,
  type Org,
  type OrgLimits,
  type OrgStatus,
} from '../orgs/repository.js';
import { findPlatformUserByEmail, insertPlatformUser, type PlatformUser } from './repository.js';
import type { LimitsInput, ListOrgsQuery, LoginInput } from './schemas.js';

const MAX_PAGE = 100;
const OBJECT_ID_HEX = /^[0-9a-f]{24}$/i;

const totpFor = (email: string, secret: Secret) =>
  new TOTP({ issuer: 'FormMorph', label: email, secret });

const totpSecretOf = ({ totpSecret, kekVersion }: PlatformUser) =>
  Secret.fromBase32(z.string().parse(openWithKek(totpSecret, kekVersion)));

/** Devuelve el URI otpauth solo al crear; `null` si ya existía (no se modifica). */
export async function createSuperadmin(email: string, password: string): Promise<string | null> {
  if (await findPlatformUserByEmail(email)) return null;

  const secret = new Secret({ size: 20 });
  const { payload, kekVersion } = sealWithKek(secret.base32);
  await insertPlatformUser({
    email,
    passwordHash: await hashPassword(password),
    totpSecret: payload,
    kekVersion,
    createdAt: new Date(),
  });
  return totpFor(email, secret).toString();
}

// Para que un email inexistente tarde lo mismo que uno real.
let dummyHash: Promise<string> | undefined;

export async function login({ email, password, totp }: LoginInput): Promise<{ token: string }> {
  const user = await findPlatformUserByEmail(email);
  dummyHash ??= hashPassword('dummy-password');
  const passwordOk = await verifyPassword(password, user?.passwordHash ?? (await dummyHash));
  // Solo se descifra el secreto si la contraseña es correcta.
  const totpOk =
    user !== null &&
    passwordOk &&
    (env.PLATFORM_TOTP === 'off' ||
      (totp !== undefined &&
        totpFor(email, totpSecretOf(user)).validate({ token: totp, window: 1 }) !== null));

  // Un solo error para no revelar qué dato falló.
  if (!user || !totpOk) {
    throw unauthorized('Credenciales inválidas', 'INVALID_CREDENTIALS');
  }
  return { token: await signAccessToken({ sub: user._id.toHexString(), kind: 'platform' }) };
}

// Lista explícita de campos: lo que se añada a `Org` (p. ej. la DEK) no se expone solo.
function toView(org: WithId<Org>) {
  const { orgName, industry, contactName, contactEmail, contactPhone } = org;
  const { status, limits, createdAt, rejectionReason } = org;
  return {
    id: org._id.toHexString(),
    orgName,
    industry,
    contactName,
    contactEmail,
    contactPhone,
    status,
    limits,
    createdAt,
    ...(rejectionReason === undefined ? {} : { rejectionReason }),
  };
}

export type OrgView = ReturnType<typeof toView>;

export async function getOrgs({
  status,
  limit,
  cursor,
}: ListOrgsQuery): Promise<{ items: OrgView[]; nextCursor: string | null }> {
  const size = Math.min(limit, MAX_PAGE);
  // Se pide uno de más para saber si hay otra página.
  const found = await listOrgs(status, cursor, size + 1);
  const items = found.slice(0, size).map(toView);
  return { items, nextCursor: found.length > size ? (items.at(-1)?.id ?? null) : null };
}

const orgNotFound = () => notFound('Organización no encontrada');

function toOrgObjectId(id: string): ObjectId {
  if (!OBJECT_ID_HEX.test(id)) throw orgNotFound();
  return new ObjectId(id);
}

const audit = (actorId: string, action: string, orgId: ObjectId) =>
  recordAudit(orgId, {
    actorId,
    actorKind: 'platform',
    action,
    resourceType: 'org',
    resourceId: orgId.toHexString(),
  });

const invalidOrgStatus = () =>
  new AppError(409, 'INVALID_ORG_STATUS', 'El estado de la organización no permite esta acción');

async function transition(
  id: ObjectId,
  from: OrgStatus,
  to: OrgStatus,
  extra?: Pick<Org, 'rejectionReason' | 'encryptedDek' | 'kekVersion'>,
): Promise<WithId<Org>> {
  const org = await transitionOrg(id, from, to, extra);
  if (org) return org;
  if (!(await orgExists(id))) throw orgNotFound();
  throw invalidOrgStatus();
}

export async function approveOrg(
  actorId: string,
  id: string,
): Promise<{ ownerInviteUrl: string }> {
  const orgId = toOrgObjectId(id);
  // En la misma operación: ninguna org queda activa sin DEK.
  await transition(orgId, 'pending', 'active', generateOrgDek());

  let url: string;
  try {
    ({ url } = await createInvite(orgId, 'owner', actorId));
  } catch (error) {
    // Sin invitación la org quedaría activa y sin forma de entrar: vuelve a `pending`.
    await transitionOrg(orgId, 'active', 'pending');
    throw error;
  }

  await audit(actorId, 'org.approve', orgId);
  return { ownerInviteUrl: url };
}

const ownerExists = () =>
  new AppError(409, 'OWNER_ALREADY_EXISTS', 'La organización ya tiene un owner');

/** Solo para orgs sin owner: el superadmin no puede entrar en una organización en marcha. */
export async function renewOwnerInvite(
  actorId: string,
  id: string,
): Promise<{ ownerInviteUrl: string }> {
  const orgId = toOrgObjectId(id);
  const org = await findOrg(orgId);
  if (!org) throw orgNotFound();
  if (org.status !== 'active') throw invalidOrgStatus();
  if (await hasOwner(orgId)) throw ownerExists();

  const invite = await createInvite(orgId, 'owner', actorId);
  await revokeOwnerInvites(orgId, invite.id);
  // La invitación anterior pudo aceptarse entretanto: en ese caso tampoco vale la nueva.
  if (await hasOwner(orgId)) {
    await revokeOwnerInvites(orgId);
    throw ownerExists();
  }

  await audit(actorId, 'org.owner_invite', orgId);
  return { ownerInviteUrl: invite.url };
}

export async function rejectOrg(actorId: string, id: string, reason: string): Promise<OrgView> {
  const orgId = toOrgObjectId(id);
  const org = await transition(orgId, 'pending', 'rejected', { rejectionReason: reason });
  await audit(actorId, 'org.reject', orgId);
  return toView(org);
}

export async function suspendOrg(actorId: string, id: string): Promise<OrgView> {
  const orgId = toOrgObjectId(id);
  const org = await transition(orgId, 'active', 'suspended');
  await audit(actorId, 'org.suspend', orgId);
  return toView(org);
}

export async function reactivateOrg(actorId: string, id: string): Promise<OrgView> {
  const orgId = toOrgObjectId(id);
  const org = await transition(orgId, 'suspended', 'active');
  await audit(actorId, 'org.reactivate', orgId);
  return toView(org);
}

export async function setOrgLimits(
  actorId: string,
  id: string,
  input: LimitsInput,
): Promise<OrgView> {
  const orgId = toOrgObjectId(id);
  // Zod ya garantiza que las claves presentes tienen valor.
  const org = await updateOrgLimits(orgId, input as Partial<OrgLimits>);
  if (!org) throw orgNotFound();
  await audit(actorId, 'org.limits', orgId);
  return toView(org);
}
