import type { Filter, ObjectId, UpdateFilter, WithId } from 'mongodb';
import {
  TenantRepository,
  type OrgId,
  type Page,
  type PageParams,
} from '../../shared/repository/tenant-repository.js';
import type { DraftInput } from './schemas.js';

export type FormStatus = 'draft' | 'published' | 'archived';

export interface Form {
  orgId: ObjectId;
  title: string;
  slug: string;
  status: FormStatus;
  /** 0 mientras no se haya publicado. */
  currentVersion: number;
  anonymous: boolean;
  closesAt: Date | null;
  maxResponses: number | null;
  draft: DraftInput;
  createdAt: Date;
  updatedAt: Date;
}

const forms = new TenantRepository<Form>('forms');

export const insertForm = (orgId: OrgId, form: Omit<Form, 'orgId'>): Promise<WithId<Form>> =>
  forms.insertOne(orgId, form);

export const findForm = (orgId: OrgId, id: ObjectId): Promise<WithId<Form> | null> =>
  forms.findOne(orgId, { _id: id });

export const pageForms = (orgId: OrgId, page: PageParams): Promise<Page<Form>> =>
  forms.paginate(orgId, {}, page);

export async function countOpenForms(orgId: OrgId): Promise<number> {
  const [result] = await forms.aggregate<{ total: number }>(orgId, [
    { $match: { status: { $ne: 'archived' } } },
    { $count: 'total' },
  ]);
  return result?.total ?? 0;
}

export async function deleteForm(orgId: OrgId, id: ObjectId): Promise<void> {
  await forms.deleteMany(orgId, { _id: id });
}

/** `false` si ningún formulario de la org cumple el filtro. */
export async function updateForm(
  orgId: OrgId,
  id: ObjectId,
  filter: Filter<Form>,
  update: UpdateFilter<Form>,
): Promise<boolean> {
  return (await forms.updateOne(orgId, { ...filter, _id: id }, update)).matchedCount === 1;
}
