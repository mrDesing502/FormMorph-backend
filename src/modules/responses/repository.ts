import type { ObjectId } from 'mongodb';
import { TenantRepository, type OrgId } from '../../shared/repository/tenant-repository.js';

export interface Consent {
  given: boolean;
  /** Texto mostrado; `null` si la versión no tiene `consentText`. */
  text: string | null;
  version: number;
  timestamp: Date;
  marketing: boolean;
}

export interface FormResponse {
  orgId: ObjectId;
  formId: ObjectId;
  version: number;
  answers: Record<string, unknown>;
  /** Cifrado por `fieldKey`; `_bi` son los blind index. */
  sensitive: Record<string, string | Record<string, string>>;
  consent: Consent | null;
  fingerprintHash?: string;
  possibleDuplicate: boolean;
  submittedAt: Date;
}

const responses = new TenantRepository<FormResponse>('responses');

export async function insertResponse(
  orgId: OrgId,
  response: Omit<FormResponse, 'orgId'>,
): Promise<ObjectId> {
  return (await responses.insertOne(orgId, response))._id;
}

export const countFormResponses = (orgId: OrgId, formId: ObjectId): Promise<number> =>
  responses.count(orgId, { formId });

export const countResponsesSince = (orgId: OrgId, since: Date): Promise<number> =>
  responses.count(orgId, { submittedAt: { $gte: since } });

export async function hasFingerprintSince(
  orgId: OrgId,
  formId: ObjectId,
  fingerprintHash: string,
  since: Date,
): Promise<boolean> {
  const filter = { formId, fingerprintHash, submittedAt: { $gte: since } };
  return (await responses.findOne(orgId, filter, { projection: { _id: 1 } })) !== null;
}

/** Solo para deshacer un envío que excedió el cupo por una carrera. */
export async function deleteResponse(orgId: OrgId, id: ObjectId): Promise<void> {
  await responses.deleteMany(orgId, { _id: id });
}
