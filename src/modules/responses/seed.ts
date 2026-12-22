/** Datos sintéticos para pruebas de rendimiento. La app no lo importa. */
import { randomInt } from 'node:crypto';
import type { ObjectId } from 'mongodb';
import { notFound } from '../../shared/errors.js';
import type { OrgId } from '../../shared/repository/tenant-repository.js';
import type { FieldDef } from '../forms/field-types.js';
import { findForm, findVersion } from '../forms/repository.js';
import { insertResponses, type FormResponse } from './repository.js';
import { validateSubmission } from './validator.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const SPREAD_DAYS = 90;
const BATCH_SIZE = 1000;

export interface SeedParams {
  orgId: OrgId;
  formId: ObjectId;
  count?: number;
}

const pick = <T>(items: T[]): T => items[randomInt(items.length)] as T;

function sample(field: FieldDef, i: number, now: Date): unknown {
  switch (field.type) {
    case 'short_text':
    case 'long_text':
      return `Texto de prueba ${i}`;
    case 'email':
      return `seed${i}@example.com`;
    case 'phone':
      return `+52 55 ${String(i).padStart(8, '0')}`;
    case 'date':
      return new Date(now.getTime() - randomInt(365) * DAY_MS).toISOString().slice(0, 10);
    case 'yes_no':
      return randomInt(2) === 1;
    case 'number': {
      const min = field.min ?? (field.max === undefined ? 0 : field.max - 100);
      const max = field.max ?? min + 100;
      return min + (randomInt(1001) / 1000) * (max - min);
    }
    case 'scale':
      return randomInt(field.min, field.max + 1);
    case 'nps':
      return randomInt(11);
    case 'single_choice':
      return pick(field.options);
    case 'multi_choice': {
      const chosen = field.options.filter(() => randomInt(2) === 1);
      return chosen.length > 0 ? chosen : [pick(field.options)];
    }
  }
}

/**
 * Inserta respuestas de la versión actual, repartidas en los últimos 90 días. No aplica cupos.
 * Los campos `sensitive` se omiten: nunca se guardan en claro.
 */
export async function seedResponses({ orgId, formId, count = 10_000 }: SeedParams): Promise<number> {
  const form = await findForm(orgId, formId);
  const version =
    form && form.currentVersion > 0
      ? await findVersion(orgId, formId, form.currentVersion)
      : null;
  if (!version) throw notFound('No hay un formulario publicado con ese id en la organización');

  const now = new Date();
  const build = (i: number): Omit<FormResponse, 'orgId'> => {
    const raw = Object.fromEntries(
      version.fields.map((field) => [field.fieldKey, sample(field, i, now)]),
    );
    const result = validateSubmission(version, raw);
    if (!result.ok) throw new Error('La semilla generó una respuesta inválida');
    return {
      formId,
      version: version.version,
      answers: result.answers,
      sensitive: {},
      consent: null,
      possibleDuplicate: false,
      submittedAt: new Date(now.getTime() - Math.floor((i / count) * SPREAD_DAYS * DAY_MS)),
    };
  };

  let inserted = 0;
  for (let start = 0; start < count; start += BATCH_SIZE) {
    const size = Math.min(BATCH_SIZE, count - start);
    const batch = Array.from({ length: size }, (_, i) => build(start + i));
    inserted += await insertResponses(orgId, batch);
  }
  return inserted;
}
