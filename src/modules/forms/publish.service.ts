import { MongoServerError, ObjectId, type Filter, type WithId } from 'mongodb';
import { AppError, badRequest, notFound } from '../../shared/errors.js';
import { buildJsonSchema } from './json-schema.js';
import {
  deleteVersion,
  findLastVersion,
  findVersion,
  insertVersion,
  pageVersions,
  updateForm,
  type Form,
  type FormVersion,
} from './repository.js';
import type { ListFormsQuery } from './schemas.js';
import { anonymousSensitive, formArchived, loadForm } from './service.js';

const DUPLICATE_KEY = 11000;
const VERSION_NUMBER = /^[1-9]\d{0,8}$/;

function toSummary({ _id, version, publishedAt, publishedBy }: WithId<FormVersion>) {
  return {
    id: _id.toHexString(),
    version,
    publishedAt,
    publishedBy: publishedBy.toHexString(),
  };
}

async function insertNextVersion(
  orgId: string,
  version: Omit<FormVersion, 'orgId' | 'version'>,
): Promise<WithId<FormVersion>> {
  const last = await findLastVersion(orgId, version.formId);
  try {
    return await insertVersion(orgId, { ...version, version: (last?.version ?? 0) + 1 });
  } catch (error) {
    if (error instanceof MongoServerError && error.code === DUPLICATE_KEY) {
      throw new AppError(409, 'VERSION_CONFLICT', 'Otra publicación ocurrió a la vez; reintenta');
    }
    throw error;
  }
}

export async function publish(orgId: string, formId: string, userId: string) {
  const form = await loadForm(orgId, formId);
  const { fields, settings } = form.draft;
  const hasSensitive = fields.some((field) => field.sensitive);
  if (form.status === 'archived') throw formArchived();
  if (fields.length === 0) {
    throw badRequest('El formulario no tiene campos', undefined, 'NO_FIELDS');
  }
  if (form.anonymous && hasSensitive) throw anonymousSensitive();

  const inserted = await insertNextVersion(orgId, {
    formId: form._id,
    fields,
    jsonSchema: buildJsonSchema(fields),
    settings,
    publishedAt: new Date(),
    publishedBy: new ObjectId(userId),
  });

  // Las condiciones van en el filtro: un archivado o un PATCH simultáneo no dejan publicar.
  const filter: Filter<Form> = {
    status: { $ne: 'archived' },
    ...(hasSensitive ? { anonymous: false } : {}),
  };
  const saved = await updateForm(orgId, form._id, filter, {
    $set: { status: 'published', updatedAt: new Date() },
    // `$max`: si dos publicaciones se cruzan, la versión actual nunca retrocede.
    $max: { currentVersion: inserted.version },
  });
  if (!saved) {
    await deleteVersion(orgId, inserted._id);
    const current = await loadForm(orgId, formId);
    throw current.status === 'archived' ? formArchived() : anonymousSensitive();
  }
  return { version: inserted.version };
}

export async function listVersions(orgId: string, formId: string, query: ListFormsQuery) {
  const { _id } = await loadForm(orgId, formId);
  const { items, nextCursor } = await pageVersions(orgId, _id, query);
  return { items: items.map(toSummary), nextCursor };
}

export async function getVersion(orgId: string, formId: string, version: string) {
  const { _id } = await loadForm(orgId, formId);
  const found = VERSION_NUMBER.test(version)
    ? await findVersion(orgId, _id, Number(version))
    : null;
  if (!found) throw notFound('Versión no encontrada');
  const { fields, jsonSchema, settings } = found;
  return { ...toSummary(found), fields, jsonSchema, settings };
}
