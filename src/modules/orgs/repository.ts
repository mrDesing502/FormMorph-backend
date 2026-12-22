import type { Collection } from 'mongodb';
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
