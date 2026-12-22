import { AppError, badRequest } from '../../shared/errors.js';
import { loadVersion, segmentFilter } from '../analytics/service.js';
import { recordAudit } from '../audit/service.js';
import type { Condition, ConditionScalar, FieldDef } from '../forms/field-types.js';
import { loadForm } from '../forms/service.js';
import { assertCurrentAccess } from '../members/service.js';
import { sensitiveOpener } from '../responses/service.js';
import { csvRow } from './csv.js';
import { countContacts, openContacts } from './repository.js';

export const MAX_EXPORT_ROWS = 50_000;

/** ¿El valor es de un dominio cerrado del campo? Un texto o número libre puede ser un dato personal. */
function isClosedValue(field: FieldDef | undefined, value: ConditionScalar): boolean {
  switch (field?.type) {
    case 'single_choice':
    case 'multi_choice':
      return field.options.includes(value as string);
    case 'yes_no':
      return typeof value === 'boolean';
    case 'scale':
      return Number.isInteger(value) && Number(value) >= field.min && Number(value) <= field.max;
    case 'nps':
      return Number.isInteger(value) && Number(value) >= 0 && Number(value) <= 10;
    default:
      return false;
  }
}

/** El segmento para el audit: campos y operadores; los valores solo si son de dominio cerrado. */
function auditableSegment(condition: Condition, fields: ReadonlyMap<string, FieldDef>): object {
  const redact = (child: Condition) => auditableSegment(child, fields);
  if ('all' in condition) return { all: condition.all.map(redact) };
  if ('any' in condition) return { any: condition.any.map(redact) };

  const { fieldKey, op } = condition;
  if (condition.op === 'answered') return { fieldKey, op };
  const { value } = condition;
  const field = fields.get(fieldKey);
  const closed = [value].flat().every((item) => isClosedValue(field, item));
  return closed ? { fieldKey, op, value } : { fieldKey, op };
}

/**
 * CSV de contactos de una versión (la actual si no se indica): `id`, `submittedAt` y todos sus
 * campos, los sensibles descifrados. Solo respuestas con `consent.marketing: true`.
 * Lo que puede fallar (y la auditoría) ocurre antes de devolver las líneas.
 */
export async function exportContacts(
  orgId: string,
  actorId: string,
  formId: string,
  { segment, version }: { segment?: Condition | undefined; version?: number | undefined },
) {
  await assertCurrentAccess(orgId, actorId, ['owner', 'editor']);
  const form = await loadForm(orgId, formId);
  if (form.anonymous) {
    throw badRequest(
      'Un formulario anónimo no tiene contactos que exportar',
      undefined,
      'ANONYMOUS_FORM',
    );
  }
  const found = await loadVersion(orgId, form._id, version ?? form.currentVersion);
  const { fields } = found;
  const filter = {
    formId: form._id,
    version: found.version,
    until: new Date(),
    segment: segment && segmentFilter(segment, fields),
  };

  const count = await countContacts(orgId, filter);
  if (count > MAX_EXPORT_ROWS) {
    throw new AppError(
      413,
      'EXPORT_TOO_LARGE',
      'Demasiadas respuestas para exportar; acota con un segmento',
      { max: MAX_EXPORT_ROWS },
    );
  }
  const open = fields.some((field) => field.sensitive) ? await sensitiveOpener(orgId) : () => ({});

  // Antes de enviar: si no se puede auditar, los datos no salen.
  await recordAudit(orgId, {
    actorId,
    actorKind: 'org',
    action: 'responses.export',
    resourceType: 'form',
    resourceId: form._id.toHexString(),
    count,
    ...(segment
      ? { segment: auditableSegment(segment, new Map(fields.map((f) => [f.fieldKey, f]))) }
      : {}),
  });
  const cursor = await openContacts(orgId, filter, MAX_EXPORT_ROWS);

  async function* lines() {
    yield csvRow(['id', 'submittedAt', ...fields.map((field) => field.fieldKey)]);
    for await (const response of cursor) {
      const sensitive: Record<string, unknown> = open(response.sensitive);
      const values = fields.map((field) => {
        const source = field.sensitive ? sensitive : response.answers;
        // `hasOwn`: un fieldKey como `constructor` no puede leer el prototipo.
        return Object.hasOwn(source, field.fieldKey) ? source[field.fieldKey] : undefined;
      });
      yield csvRow([response._id.toHexString(), response.submittedAt.toISOString(), ...values]);
    }
  }

  return { filename: `contactos-${form._id.toHexString()}-v${found.version}.csv`, lines: lines() };
}
