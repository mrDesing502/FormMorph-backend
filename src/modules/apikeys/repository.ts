import type { ObjectId, WithId } from 'mongodb';
import type { TokenKind } from '../../shared/context.js';
import {
  TenantRepository,
  type OrgId,
  type Page,
  type PageParams,
} from '../../shared/repository/tenant-repository.js';

export interface ApiKey {
  kind: TokenKind;
  /** Solo en las keys de organización. */
  orgId?: ObjectId;
  name: string;
  scopes: string[];
  /** SHA-256 en hex de la key completa; la key en claro no se guarda. */
  hash: string;
  /** Primeros caracteres de la key, solo para reconocerla. */
  prefix: string;
  createdBy: ObjectId;
  createdAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
}

// Keys de organización. Las de plataforma y la búsqueda por hash: `global.repository.ts`.
const apiKeys = new TenantRepository<ApiKey>('api_keys');

export const insertOrgKey = (orgId: OrgId, key: Omit<ApiKey, 'orgId'>): Promise<WithId<ApiKey>> =>
  apiKeys.insertOne(orgId, key);

export const countActiveOrgKeys = (orgId: OrgId): Promise<number> =>
  apiKeys.count(orgId, { kind: 'org', revokedAt: null });

export const deleteOrgKey = async (orgId: OrgId, id: ObjectId): Promise<void> => {
  await apiKeys.deleteMany(orgId, { _id: id });
};

export const pageOrgKeys = (orgId: OrgId, page: PageParams): Promise<Page<ApiKey>> =>
  apiKeys.paginate(orgId, { kind: 'org' }, page);

export const orgKeyExists = async (orgId: OrgId, id: ObjectId): Promise<boolean> =>
  (await apiKeys.findOne(orgId, { _id: id, kind: 'org' }, { projection: { _id: 1 } })) !== null;

/** `true` solo si estaba activa y se revocó ahora. */
export const revokeOrgKey = async (orgId: OrgId, id: ObjectId, at: Date): Promise<boolean> =>
  (
    await apiKeys.updateOne(
      orgId,
      { _id: id, kind: 'org', revokedAt: null },
      { $set: { revokedAt: at } },
    )
  ).modifiedCount === 1;
