import type { Filter, FindCursor, ObjectId, WithId } from 'mongodb';
import type { BlindIndexKind } from '../../shared/crypto/blind-index.js';
import {
  TenantRepository,
  type OrgId,
  type Page,
  type PageParams,
} from '../../shared/repository/tenant-repository.js';

export interface Consent {
  given: boolean;
  /** Texto mostrado; `null` si la versión no tiene `consentText`. */
  text: string | null;
  version: number;
  timestamp: Date;
  marketing: boolean;
}

/** Los documentos antiguos guardan un solo índice como string; Mongo compara igual ambas formas. */
export type BlindIndexes = Partial<Record<BlindIndexKind, string | string[]>>;

export interface FormResponse {
  orgId: ObjectId;
  formId: ObjectId;
  version: number;
  answers: Record<string, unknown>;
  /** Cifrado por `fieldKey`; `_bi` son los blind index de todo email y teléfono, sensible o no. */
  sensitive: Record<string, string | BlindIndexes>;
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

export const insertResponses = (
  orgId: OrgId,
  batch: Omit<FormResponse, 'orgId'>[],
): Promise<number> => responses.insertMany(orgId, batch);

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

export interface ResponseFilter {
  formId: ObjectId;
  version?: number | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
}

export function pageResponses(
  orgId: OrgId,
  { formId, version, from, to }: ResponseFilter,
  page: PageParams,
): Promise<Page<FormResponse>> {
  const submittedAt = { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) };
  const filter: Filter<FormResponse> = {
    formId,
    ...(version === undefined ? {} : { version }),
    ...(from || to ? { submittedAt } : {}),
  };
  return responses.paginate(orgId, filter, page);
}

export const findResponse = (orgId: OrgId, id: ObjectId): Promise<WithId<FormResponse> | null> =>
  responses.findOne(orgId, { _id: id });

export const versionResponsesCursor = (
  orgId: OrgId,
  formId: ObjectId,
  version: number,
): Promise<FindCursor<WithId<FormResponse>>> =>
  responses.cursor(
    orgId,
    { formId, version },
    { projection: { answers: 1, sensitive: 1 }, batchSize: 500 },
  );

export async function setBlindIndexes(
  orgId: OrgId,
  id: ObjectId,
  indexes: BlindIndexes,
): Promise<void> {
  await responses.updateOne(orgId, { _id: id }, { $set: { 'sensitive._bi': indexes } });
}

/** Borra las respuestas que coincidan con cualquiera de los blind index, en todos los formularios. */
export async function deleteByBlindIndex(
  orgId: OrgId,
  indexes: Partial<Record<BlindIndexKind, string>>,
): Promise<number> {
  const $or = Object.entries(indexes).map(([kind, value]) => ({ [`sensitive._bi.${kind}`]: value }));
  // Un `$or` vacío es un error en Mongo; sin criterios no se borra nada.
  if ($or.length === 0) return 0;
  return (await responses.deleteMany(orgId, { $or })).deletedCount;
}

export const deleteResponsesBefore = async (orgId: OrgId, before: Date): Promise<number> =>
  (await responses.deleteMany(orgId, { submittedAt: { $lt: before } })).deletedCount;
