import type { Document, Filter } from 'mongodb';
import { badRequest } from '../../shared/errors.js';
import { conditionSchema, type Condition } from '../forms/field-types.js';

export const invalidSegment = (details?: unknown) =>
  badRequest('Segmento inválido', details, 'INVALID_SEGMENT');

/** Claves desconocidas (`$where`, `$expr`…) y `fieldKey` con `.` o `$` no pasan el esquema. */
export function parseSegment(input: unknown): Condition {
  const parsed = conditionSchema.safeParse(input);
  if (!parsed.success) throw invalidSegment();
  return parsed.data;
}

function toFilter(condition: Condition): Filter<Document> {
  if ('all' in condition) return { $and: condition.all.map(toFilter) };
  if ('any' in condition) return { $or: condition.any.map(toFilter) };

  const path = `answers.${condition.fieldKey}`;
  // Igual que `isEmpty` del evaluador: sin respuesta, toda comparación es falsa (también `neq`).
  const answered: Filter<Document>[] = [
    { [path]: { $exists: true } },
    { [path]: { $ne: null } },
    { [path]: { $ne: '' } },
    { [path]: { $ne: [] } },
  ];
  // Sobre arrays, `$eq`/`$in` son "contiene (alguna)" y `$ne` es "no contiene".
  switch (condition.op) {
    case 'answered':
      return { $and: answered };
    case 'eq':
      return { $and: [...answered, { [path]: { $eq: condition.value } }] };
    case 'neq':
      return { $and: [...answered, { [path]: { $ne: condition.value } }] };
    case 'in':
      return { $and: [...answered, { [path]: { $in: condition.value } }] };
    default:
      // `gt`/`lt`… sobre un array difieren del evaluador; el service los rechaza por tipo de campo.
      return { $and: [...answered, { [path]: { [`$${condition.op}`]: condition.value } }] };
  }
}

/** Filtro de Mongo sobre `answers` con la misma semántica que `evaluate`. */
export function segmentToMatch(condition: Condition): Filter<Document> {
  return toFilter(parseSegment(condition));
}
