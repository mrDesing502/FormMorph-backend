import { ObjectId } from 'mongodb';
import { isDuplicateKeyError } from '../../shared/db.js';
import { AppError, notFound } from '../../shared/errors.js';
import { recordAudit } from '../audit/service.js';
import {
  existsPendingByEmail,
  findOrg,
  findOrgLimits,
  findOrgNames,
  findOrgStatus,
  findOrgView,
  findOrgIds,
  findOrgsWithRetention,
  insertOrg,
  setRetentionDays,
  type OrgLimits,
  type OrgStatus,
} from './repository.js';
import type { OrgRequestInput, OrgSettingsInput } from './schemas.js';

const DEFAULT_LIMITS: OrgLimits = { maxForms: 20, maxResponsesPerMonth: 5000 };

const requestPending = () =>
  new AppError(409, 'ORG_REQUEST_PENDING', 'Ya hay una solicitud pendiente con ese email');

export async function requestOrg(input: OrgRequestInput): Promise<{ id: string; status: OrgStatus }> {
  if (await existsPendingByEmail(input.contactEmail)) throw requestPending();

  const status: OrgStatus = 'pending';
  try {
    const id = await insertOrg({
      ...input,
      status,
      limits: { ...DEFAULT_LIMITS },
      createdAt: new Date(),
    });
    return { id, status };
  } catch (error) {
    // Dos envíos simultáneos pasan el chequeo; decide el índice único.
    if (isDuplicateKeyError(error)) throw requestPending();
    throw error;
  }
}

export async function assertOrgActive(orgId: ObjectId): Promise<void> {
  const status = await findOrgStatus(orgId);
  if (status === 'active') return;
  if (status === 'suspended') {
    throw new AppError(403, 'ORG_SUSPENDED', 'La organización está suspendida');
  }
  throw new AppError(403, 'ORG_NOT_ACTIVE', 'La organización no está activa');
}

export async function getOrgLimits(orgId: ObjectId): Promise<OrgLimits> {
  const limits = await findOrgLimits(orgId);
  if (!limits) throw notFound('Organización no encontrada');
  return limits;
}

export const getOrg = (id: ObjectId) => findOrg(id);

export const getOrgsWithRetention = () => findOrgsWithRetention();

/** Solo para migraciones. */
export const getOrgIds = () => findOrgIds();

/** Nombres en el mismo orden que `orgIds`. */
export async function getOrgNames(orgIds: ObjectId[]): Promise<{ id: string; name: string }[]> {
  const found = await findOrgNames(orgIds);
  const names = new Map(found.map((org) => [org._id.toHexString(), org.orgName]));
  return orgIds.map((orgId) => {
    const id = orgId.toHexString();
    return { id, name: names.get(id) ?? '' };
  });
}

export async function getOrgView(orgId: string) {
  const org = await findOrgView(new ObjectId(orgId));
  if (!org) throw notFound('Organización no encontrada');
  const { maxForms, maxResponsesPerMonth } = org.limits;
  return {
    id: orgId,
    orgName: org.orgName,
    industry: org.industry,
    limits: { maxForms, maxResponsesPerMonth },
    retentionDays: org.retentionDays ?? null,
  };
}

export async function updateSettings(
  orgId: string,
  actorId: string,
  { retentionDays }: OrgSettingsInput,
): Promise<OrgSettingsInput> {
  if (!(await setRetentionDays(new ObjectId(orgId), retentionDays))) {
    throw notFound('Organización no encontrada');
  }
  await recordAudit(orgId, {
    actorId,
    actorKind: 'org',
    action: 'org.settings.update',
    resourceType: 'org',
    resourceId: orgId,
  });
  return { retentionDays };
}
