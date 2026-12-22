import { randomInt } from 'node:crypto';
import { ObjectId, type Filter, type WithId } from 'mongodb';
import { AppError, badRequest, notFound } from '../../shared/errors.js';
import { getOrgLimits } from '../orgs/service.js';
import { incompatibleTarget } from '../responses/conditions.js';
import { conditionFieldKeys, type FieldDef } from './field-types.js';
import {
  countOpenForms,
  deleteForm,
  findForm,
  hasSensitiveVersion,
  insertForm,
  pageForms,
  updateForm,
  type Form,
} from './repository.js';
import type { CreateFormInput, DraftInput, ListFormsQuery, UpdateFormInput } from './schemas.js';

const OBJECT_ID_HEX = /^[0-9a-f]{24}$/i;
const SLUG_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const SLUG_LENGTH = 10;

const newSlug = () =>
  Array.from({ length: SLUG_LENGTH }, () => SLUG_ALPHABET[randomInt(SLUG_ALPHABET.length)]).join('');

const formNotFound = () => notFound('Formulario no encontrado');

export const formArchived = () => new AppError(409, 'FORM_ARCHIVED', 'El formulario está archivado');

export const anonymousSensitive = () =>
  badRequest(
    'Un formulario anónimo no admite campos sensibles',
    undefined,
    'ANONYMOUS_SENSITIVE_FIELD',
  );

function toSummary(form: WithId<Form>) {
  const { title, slug, status, currentVersion, anonymous, closesAt, maxResponses } = form;
  return {
    id: form._id.toHexString(),
    title,
    slug,
    status,
    currentVersion,
    anonymous,
    closesAt,
    maxResponses,
    createdAt: form.createdAt,
    updatedAt: form.updatedAt,
  };
}

const toDetail = (form: WithId<Form>) => ({ ...toSummary(form), draft: form.draft });

export async function loadForm(orgId: string, formId: string): Promise<WithId<Form>> {
  const form = OBJECT_ID_HEX.test(formId) ? await findForm(orgId, new ObjectId(formId)) : null;
  if (!form) throw formNotFound();
  return form;
}

/** Las condiciones solo pueden mirar campos anteriores: así no hay ciclos. */
export function assertValidFields(fields: FieldDef[]): void {
  const previous = new Map<string, FieldDef>();
  for (const field of fields) {
    const { fieldKey, visibleIf, requiredIf } = field;
    if (previous.has(fieldKey)) {
      throw badRequest('fieldKey repetido', { fieldKey }, 'DUPLICATE_FIELD_KEY');
    }
    for (const condition of [visibleIf, requiredIf]) {
      if (!condition) continue;
      const target = conditionFieldKeys(condition).find((key) => !previous.has(key));
      if (target !== undefined) {
        throw badRequest(
          'La condición debe apuntar a un campo anterior',
          { fieldKey, target },
          'INVALID_CONDITION',
        );
      }
      const incompatible = incompatibleTarget(condition, previous);
      if (incompatible !== undefined) {
        throw badRequest(
          'La condición no es compatible con el tipo del campo',
          { fieldKey, target: incompatible },
          'INVALID_CONDITION',
        );
      }
    }
    previous.set(fieldKey, field);
  }
}

export async function createForm(
  orgId: string,
  input: CreateFormInput,
  draft: DraftInput = { fields: [], settings: {} },
) {
  assertValidFields(draft.fields);
  if (input.anonymous && draft.fields.some((field) => field.sensitive)) throw anonymousSensitive();
  const { maxForms } = await getOrgLimits(new ObjectId(orgId));
  const limitReached = () =>
    new AppError(403, 'LIMIT_REACHED', 'Se alcanzó el límite de formularios', { maxForms });
  if ((await countOpenForms(orgId)) >= maxForms) throw limitReached();

  const now = new Date();
  const form = await insertForm(orgId, {
    ...input,
    slug: newSlug(),
    status: 'draft',
    currentVersion: 0,
    closesAt: null,
    maxResponses: null,
    draft,
    createdAt: now,
    updatedAt: now,
  });
  // Dos altas simultáneas podrían pasar ambas el conteo: se deshace.
  if ((await countOpenForms(orgId)) > maxForms) {
    await deleteForm(orgId, form._id);
    throw limitReached();
  }
  return toDetail(form);
}

export async function listForms(orgId: string, query: ListFormsQuery) {
  const { items, nextCursor } = await pageForms(orgId, query);
  return { items: items.map(toSummary), nextCursor };
}

export async function getForm(orgId: string, formId: string) {
  return toDetail(await loadForm(orgId, formId));
}

export async function saveDraft(orgId: string, formId: string, draft: DraftInput) {
  const { _id } = await loadForm(orgId, formId);
  assertValidFields(draft.fields);

  // La condición va en el filtro para que un PATCH simultáneo no deje la combinación prohibida.
  const hasSensitive = draft.fields.some((field) => field.sensitive);
  const filter: Filter<Form> = {
    status: { $ne: 'archived' },
    ...(hasSensitive ? { anonymous: false } : {}),
  };
  const saved = await updateForm(orgId, _id, filter, { $set: { draft, updatedAt: new Date() } });
  if (!saved) {
    const current = await loadForm(orgId, formId);
    throw current.status === 'archived' ? formArchived() : anonymousSensitive();
  }
  return getForm(orgId, formId);
}

export async function patchForm(orgId: string, formId: string, input: UpdateFormInput) {
  const { _id, currentVersion } = await loadForm(orgId, formId);
  const toAnonymous = input.anonymous === true;
  if (toAnonymous && (await hasSensitiveVersion(orgId, _id))) throw anonymousSensitive();
  // `currentVersion` en el filtro: una publicación cruzada obliga a repetir la comprobación.
  const filter: Filter<Form> = {
    status: { $ne: 'archived' },
    ...(toAnonymous ? { 'draft.fields.sensitive': { $ne: true }, currentVersion } : {}),
  };
  const changes = Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== undefined),
  );
  const saved = await updateForm(orgId, _id, filter, {
    $set: { ...changes, updatedAt: new Date() },
  });
  if (!saved) {
    const current = await loadForm(orgId, formId);
    if (current.status === 'archived') throw formArchived();
    if (current.currentVersion !== currentVersion) {
      throw new AppError(409, 'VERSION_CONFLICT', 'Se publicó una versión a la vez; reintenta');
    }
    throw anonymousSensitive();
  }
  return getForm(orgId, formId);
}

/** Idempotente. */
export async function archiveForm(orgId: string, formId: string) {
  const { _id } = await loadForm(orgId, formId);
  await updateForm(
    orgId,
    _id,
    { status: { $ne: 'archived' } },
    { $set: { status: 'archived', updatedAt: new Date() } },
  );
  return getForm(orgId, formId);
}
