import type { ObjectId, WithId } from 'mongodb';
import {
  TenantRepository,
  type OrgId,
  type Page,
  type PageParams,
} from '../../shared/repository/tenant-repository.js';
import type { Condition } from '../forms/field-types.js';

export interface Segment {
  orgId: ObjectId;
  formId: ObjectId;
  name: string;
  segment: Condition;
  createdBy: ObjectId;
  createdAt: Date;
}

const segments = new TenantRepository<Segment>('segments');

export const insertSegment = (
  orgId: OrgId,
  segment: Omit<Segment, 'orgId'>,
): Promise<WithId<Segment>> => segments.insertOne(orgId, segment);

export const pageSegments = (
  orgId: OrgId,
  formId: ObjectId | undefined,
  page: PageParams,
): Promise<Page<Segment>> => segments.paginate(orgId, formId ? { formId } : {}, page);
