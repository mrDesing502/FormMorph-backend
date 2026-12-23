import { ObjectId, type Collection, type Filter, type WithId } from 'mongodb';
import { getDb } from '../../shared/db.js';
import type { OrgRequestInput } from './schemas.js';

export type OrgStatus = 'pending' | 'active' | 'rejected' | 'suspended';

export interface OrgLimits {
  maxForms: number;
  maxResponsesPerMonth: number;
}

export interface Org extends OrgRequestInput {
  status: OrgStatus;
  limits: OrgLimits;
  createdAt: Date;
  rejectionReason?: string;
  /** Días que se conservan las respuestas; sin valor, no se borran. */
  retentionDays?: number;
  /** DEK cifrada con la KEK; se genera al aprobar. */
  encryptedDek?: string;
  kekVersion?: number;
}

// `orgs` es la propia organización: no va por `TenantRepository`.
async function collection(): Promise<Collection<Org>> {
  return (await getDb()).collection<Org>('orgs');
}

export async function existsPendingByEmail(contactEmail: string): Promise<boolean> {
  const orgs = await collection();
  const found = await orgs.findOne({ contactEmail, status: 'pending' }, { projection: { _id: 1 } });
  return found !== null;
}

export async function insertOrg(org: Org): Promise<string> {
  const orgs = await collection();
  const { insertedId } = await orgs.insertOne({ ...org });
  return insertedId.toHexString();
}

/** Orden por `_id` descendente. Devuelve hasta `limit` documentos anteriores a `cursor`. */
export async function listOrgs(
  status: OrgStatus | undefined,
  cursor: string | undefined,
  limit: number,
): Promise<WithId<Org>[]> {
  const filter: Filter<Org> = {
    ...(status === undefined ? {} : { status }),
    ...(cursor === undefined ? {} : { _id: { $lt: new ObjectId(cursor) } }),
  };
  const orgs = await collection();
  return orgs.find(filter).sort({ _id: -1 }).limit(limit).toArray();
}

export async function findOrg(id: ObjectId): Promise<WithId<Org> | null> {
  const orgs = await collection();
  return orgs.findOne({ _id: id });
}

/** Proyección cerrada: la DEK y los datos de contacto ni siquiera se leen. */
export async function findOrgView(
  id: ObjectId,
): Promise<Pick<Org, 'orgName' | 'industry' | 'limits' | 'retentionDays'> | null> {
  const orgs = await collection();
  return orgs.findOne(
    { _id: id },
    { projection: { _id: 0, orgName: 1, industry: 1, limits: 1, retentionDays: 1 } },
  );
}

export async function findOrgNames(ids: ObjectId[]): Promise<WithId<Pick<Org, 'orgName'>>[]> {
  const orgs = await collection();
  return orgs.find({ _id: { $in: ids } }, { projection: { orgName: 1 } }).toArray();
}

export async function orgExists(id: ObjectId): Promise<boolean> {
  const orgs = await collection();
  return (await orgs.findOne({ _id: id }, { projection: { _id: 1 } })) !== null;
}

/** Cambio atómico: `null` si no existe o ya no está en `from`. */
export async function transitionOrg(
  id: ObjectId,
  from: OrgStatus,
  to: OrgStatus,
  extra: Pick<Org, 'rejectionReason' | 'encryptedDek' | 'kekVersion'> = {},
): Promise<WithId<Org> | null> {
  const orgs = await collection();
  return orgs.findOneAndUpdate(
    { _id: id, status: from },
    { $set: { ...extra, status: to } },
    { returnDocument: 'after' },
  );
}

export async function updateOrgLimits(
  id: ObjectId,
  limits: Partial<OrgLimits>,
): Promise<WithId<Org> | null> {
  const orgs = await collection();
  const set = Object.fromEntries(
    Object.entries(limits).map(([key, value]) => [`limits.${key}`, value]),
  );
  return orgs.findOneAndUpdate({ _id: id }, { $set: set }, { returnDocument: 'after' });
}

export async function findOrgStatus(id: ObjectId): Promise<OrgStatus | null> {
  const orgs = await collection();
  return (await orgs.findOne({ _id: id }, { projection: { status: 1 } }))?.status ?? null;
}

export async function findOrgLimits(id: ObjectId): Promise<OrgLimits | null> {
  const orgs = await collection();
  return (await orgs.findOne({ _id: id }, { projection: { limits: 1 } }))?.limits ?? null;
}

export async function setRetentionDays(id: ObjectId, days: number | null): Promise<boolean> {
  const orgs = await collection();
  const update =
    days === null
      ? { $unset: { retentionDays: true as const } }
      : { $set: { retentionDays: days } };
  return (await orgs.updateOne({ _id: id }, update)).matchedCount === 1;
}

export async function findOrgsWithRetention(): Promise<{ _id: ObjectId; retentionDays: number }[]> {
  const orgs = await collection();
  const found = await orgs
    .find({ retentionDays: { $gte: 1 } }, { projection: { retentionDays: 1 } })
    .toArray();
  return found.flatMap(({ _id, retentionDays }) =>
    retentionDays === undefined ? [] : [{ _id, retentionDays }],
  );
}

export async function findOrgIds(): Promise<ObjectId[]> {
  const orgs = await collection();
  const found = await orgs.find({}, { projection: { _id: 1 } }).toArray();
  return found.map(({ _id }) => _id);
}
