import { ObjectId, type WithId } from 'mongodb';
import { blindIndex, fingerprint, type BlindIndexKind } from '../../shared/crypto/blind-index.js';
import { encryptValue, getOrgDek } from '../../shared/crypto/envelope.js';
import { AppError, badRequest, gone, notFound } from '../../shared/errors.js';
import type { FieldDef } from '../forms/field-types.js';
import { findFormBySlug, findVersion, type Form } from '../forms/repository.js';
import { getOrg } from '../orgs/service.js';
import type { Org } from '../orgs/repository.js';
import {
  countFormResponses,
  countResponsesSince,
  deleteResponse,
  hasFingerprintSince,
  insertResponse,
  type FormResponse,
} from '../responses/repository.js';
import { validateSubmission, type FieldError } from '../responses/validator.js';
import type { SubmitInput } from './schemas.js';

const SLUG = /^[0-9A-Za-z]{10}$/;
const DUPLICATE_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface Client {
  ip: string;
  userAgent: string;
}

const formNotFound = () => notFound('Formulario no encontrado');
const formClosed = () => gone('El formulario ya no acepta respuestas', 'FORM_CLOSED');
const limitReached = () => gone('El formulario alcanzó su cupo de respuestas', 'LIMIT_REACHED');

const invalidAnswers = (errors: FieldError[]) =>
  badRequest('Respuestas inválidas', errors, 'VALIDATION_ERROR');

/** Inicio del mes en UTC. */
const monthStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

/** `extra`: 0 antes de guardar (no queda sitio), 1 después (se pasó por una carrera). */
async function isOverQuota(form: WithId<Form>, org: WithId<Org>, extra: 0 | 1): Promise<boolean> {
  const { orgId, _id, maxResponses } = form;
  if (maxResponses !== null) {
    if ((await countFormResponses(orgId, _id)) >= maxResponses + extra) return true;
  }
  const monthly = await countResponsesSince(orgId, monthStart(new Date()));
  return monthly >= org.limits.maxResponsesPerMonth + extra;
}

/** Formulario publicado que todavía acepta respuestas. */
async function loadOpenForm(slug: string) {
  const form = SLUG.test(slug) ? await findFormBySlug(slug) : null;
  if (!form || form.currentVersion === 0) throw formNotFound();
  const org = await getOrg(form.orgId);
  if (org?.status === 'suspended') {
    throw gone('La organización está suspendida', 'ORG_SUSPENDED');
  }
  if (org?.status !== 'active') throw formNotFound();
  if (form.status === 'archived') throw formClosed();
  if (form.closesAt !== null && form.closesAt.getTime() <= Date.now()) throw formClosed();
  if (await isOverQuota(form, org, 0)) throw limitReached();
  return { form, org };
}

const hasSensitive = (fields: FieldDef[]) => fields.some((field) => field.sensitive);

export async function getPublicForm(slug: string) {
  const { form } = await loadOpenForm(slug);
  const version = await findVersion(form.orgId, form._id, form.currentVersion);
  if (!version) throw formNotFound();
  const { fields, settings } = version;
  return {
    title: form.title,
    version: version.version,
    fields,
    ...(hasSensitive(fields) ? { consentText: settings.consentText ?? null } : {}),
  };
}

/** Cifra los valores y calcula los blind index del primer campo `email` y del primer `phone`. */
function seal(
  org: WithId<Org>,
  fields: FieldDef[],
  values: Record<string, unknown>,
): FormResponse['sensitive'] {
  const present = fields.filter((field) => Object.hasOwn(values, field.fieldKey));
  if (present.length === 0) return {};

  const indexes: Partial<Record<BlindIndexKind, string>> = {};
  for (const { fieldKey, type } of present) {
    if ((type !== 'email' && type !== 'phone') || indexes[type] !== undefined) continue;
    const value = String(values[fieldKey]);
    if (type === 'phone' && !/\d/.test(value)) {
      throw invalidAnswers([{ fieldKey, code: 'INVALID', message: 'Valor inválido' }]);
    }
    indexes[type] = blindIndex(org._id, type, value);
  }

  const dek = getOrgDek(org);
  const sealed: FormResponse['sensitive'] = Object.fromEntries(
    present.map(({ fieldKey }) => [fieldKey, encryptValue(dek, values[fieldKey])]),
  );
  if (Object.keys(indexes).length > 0) sealed['_bi'] = indexes;
  return sealed;
}

export async function submitResponse(slug: string, input: SubmitInput, client: Client) {
  const { form, org } = await loadOpenForm(slug);
  const { orgId, _id: formId } = form;

  // Solo hasta `currentVersion`: una publicación a medias todavía no existe para el público.
  const version =
    input.version <= form.currentVersion ? await findVersion(orgId, formId, input.version) : null;
  if (!version) throw new AppError(404, 'VERSION_NOT_FOUND', 'Versión no encontrada');

  const needsConsent = hasSensitive(version.fields);
  if (needsConsent && input.consent?.given !== true) {
    throw badRequest('Se requiere tu consentimiento', undefined, 'CONSENT_REQUIRED');
  }

  const result = validateSubmission(version, input.answers);
  if (!result.ok) throw invalidAnswers(result.errors);
  const sensitive = seal(org, version.fields, result.sensitive);

  // Va después de validar para que el bot no distinga esta respuesta de una real.
  const { website } = input;
  if (website !== undefined && website !== null && website !== '') {
    return { id: new ObjectId().toHexString() };
  }

  const now = new Date();
  const fingerprintHash = form.anonymous
    ? undefined
    : fingerprint(client.ip, client.userAgent, formId);
  const possibleDuplicate =
    fingerprintHash !== undefined &&
    (await hasFingerprintSince(
      orgId,
      formId,
      fingerprintHash,
      new Date(now.getTime() - DUPLICATE_WINDOW_MS),
    ));

  const id = await insertResponse(orgId, {
    formId,
    version: version.version,
    answers: result.answers,
    sensitive,
    consent: input.consent
      ? {
          given: input.consent.given,
          text: needsConsent ? (version.settings.consentText ?? null) : null,
          version: version.version,
          timestamp: now,
          marketing: input.consent.marketing,
        }
      : null,
    ...(fingerprintHash === undefined ? {} : { fingerprintHash }),
    possibleDuplicate,
    submittedAt: now,
  });
  // Dos envíos simultáneos podrían pasar ambos el conteo: se deshace.
  if (await isOverQuota(form, org, 1)) {
    await deleteResponse(orgId, id);
    throw limitReached();
  }
  return { id: id.toHexString() };
}
