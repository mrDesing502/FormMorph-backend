import type { Document } from 'mongodb';
import { TenantRepository, type OrgId } from '../../shared/repository/tenant-repository.js';
import type { FormResponse } from '../responses/repository.js';

export interface FacetRow {
  _id?: unknown;
  count: number;
  total?: number;
}

export type Facets = Record<string, FacetRow[]>;

const responses = new TenantRepository<FormResponse>('responses');

export async function runFacets(orgId: OrgId, pipeline: Document[]): Promise<Facets> {
  const [result] = await responses.aggregate<Facets>(orgId, pipeline);
  return result ?? {};
}
