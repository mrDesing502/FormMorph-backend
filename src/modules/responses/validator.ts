import { Ajv, type ValidateFunction } from 'ajv';
import addFormats from 'ajv-formats';
import type { FormVersion } from '../forms/repository.js';
import { evaluate, isEmpty } from './conditions.js';

export type ValidatableVersion = Pick<FormVersion, 'formId' | 'version' | 'fields' | 'jsonSchema'>;

export interface FieldError {
  fieldKey: string;
  code: 'REQUIRED' | 'INVALID';
  message: string;
}

export type SubmissionResult =
  | { ok: true; answers: Record<string, unknown>; sensitive: Record<string, unknown> }
  | { ok: false; errors: FieldError[] };

const MAX_CACHED = 500;
// El orden de inserción del Map es el de uso: el primero es el menos usado.
const cache = new Map<string, ValidateFunction>();

/**
 * Un Ajv por versión: una instancia compartida retiene los esquemas compilados y la
 * expulsión del LRU no liberaría memoria. El esquema lo genera `buildJsonSchema`.
 */
function compile(schema: object): ValidateFunction {
  const ajv = new Ajv({ allErrors: true, ownProperties: true, meta: false, validateSchema: false });
  addFormats.default(ajv, ['email', 'date']);
  return ajv.compile(schema);
}

function validatorFor({ formId, version, jsonSchema }: ValidatableVersion): ValidateFunction {
  const key = `${String(formId)}:${version}`;
  let validate = cache.get(key);
  if (validate) cache.delete(key);
  else validate = compile(jsonSchema);
  cache.set(key, validate);
  if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value ?? key);
  return validate;
}

/** Los errores nunca repiten el valor recibido (puede ser sensible). */
export function validateSubmission(
  version: ValidatableVersion,
  rawAnswers: Record<string, unknown>,
): SubmissionResult {
  // En el orden de los campos: las condiciones solo miran respuestas anteriores ya filtradas.
  const accepted: Record<string, unknown> = {};
  const missing = new Set<string>();
  for (const { fieldKey, required, visibleIf, requiredIf } of version.fields) {
    if (visibleIf && !evaluate(visibleIf, accepted)) continue;
    const value = Object.hasOwn(rawAnswers, fieldKey) ? rawAnswers[fieldKey] : undefined;
    if (!isEmpty(value)) accepted[fieldKey] = value;
    else if (required || (requiredIf && evaluate(requiredIf, accepted))) missing.add(fieldKey);
  }

  const validate = validatorFor(version);
  const invalid = new Set<string>();
  if (!validate(accepted)) {
    for (const { instancePath } of validate.errors ?? []) {
      invalid.add(instancePath.split('/')[1] ?? '');
    }
  }

  if (missing.size > 0 || invalid.size > 0) {
    const errors = version.fields.flatMap(({ fieldKey }): FieldError[] => {
      if (missing.has(fieldKey)) {
        return [{ fieldKey, code: 'REQUIRED', message: 'Campo obligatorio' }];
      }
      return invalid.has(fieldKey)
        ? [{ fieldKey, code: 'INVALID', message: 'Valor inválido' }]
        : [];
    });
    return { ok: false, errors };
  }

  const answers: Record<string, unknown> = {};
  const sensitive: Record<string, unknown> = {};
  for (const field of version.fields) {
    if (!Object.hasOwn(accepted, field.fieldKey)) continue;
    (field.sensitive ? sensitive : answers)[field.fieldKey] = accepted[field.fieldKey];
  }
  return { ok: true, answers, sensitive };
}
