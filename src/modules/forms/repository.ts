import type { Filter, ObjectId, UpdateFilter, WithId } from 'mongodb';
import { getDb } from '../../shared/db.js';
import {
  TenantRepository,
  type OrgId,
  type Page,
  type PageParams,
} from '../../shared/repository/tenant-repository.js';
import type { FieldDef } from './field-types.js';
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

/**
 * Única consulta sin `orgId`: el envío público solo conoce el `slug`, y de aquí sale la org.
 */
export async function findFormBySlug(slug: string): Promise<WithId<Form> | null> {
  return (await getDb()).collection<Form>('forms').findOne({ slug });
}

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

/** Inmutable: una versión publicada nunca se actualiza. */
export interface FormVersion {
  orgId: ObjectId;
  formId: ObjectId;
  version: number;
  fields: FieldDef[];
  jsonSchema: object;
  settings: DraftInput['settings'];
  publishedAt: Date;
  publishedBy: ObjectId;
}

const versions = new TenantRepository<FormVersion>('form_versions');

export const insertVersion = (
  orgId: OrgId,
  version: Omit<FormVersion, 'orgId'>,
): Promise<WithId<FormVersion>> => versions.insertOne(orgId, version);

export async function findLastVersion(
  orgId: OrgId,
  formId: ObjectId,
): Promise<WithId<FormVersion> | null> {
  const [last] = await versions.find(orgId, { formId }, { sort: { version: -1 }, limit: 1 });
  return last ?? null;
}

export const findVersion = (
  orgId: OrgId,
  formId: ObjectId,
  version: number,
): Promise<WithId<FormVersion> | null> => versions.findOne(orgId, { formId, version });

export async function hasSensitiveVersion(orgId: OrgId, formId: ObjectId): Promise<boolean> {
  const filter = { formId, 'fields.sensitive': true };
  return (await versions.findOne(orgId, filter, { projection: { _id: 1 } })) !== null;
}

/** Versiones con alguna pregunta de email o teléfono. */
export const findContactVersions = (orgId: OrgId): Promise<WithId<FormVersion>[]> =>
  versions.find(orgId, { 'fields.type': { $in: ['email', 'phone'] } });

export const pageVersions = (
  orgId: OrgId,
  formId: ObjectId,
  page: PageParams,
): Promise<Page<FormVersion>> => versions.paginate(orgId, { formId }, page);

/** Solo para deshacer una publicación que no llegó a completarse. */
export async function deleteVersion(orgId: OrgId, id: ObjectId): Promise<void> {
  await versions.deleteMany(orgId, { _id: id });
}
