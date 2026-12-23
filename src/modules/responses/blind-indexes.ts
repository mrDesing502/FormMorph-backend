import { blindIndex } from '../../shared/crypto/blind-index.js';
import type { FieldDef } from '../forms/field-types.js';
import type { BlindIndexes } from './repository.js';

/** Un teléfono sin dígitos no se puede normalizar ni, por tanto, buscar. */
export const isIndexablePhone = (value: unknown): boolean => /\d/.test(String(value));

/**
 * Blind index de todos los campos `email` y `phone`, sensibles o no: el derecho al olvido
 * tiene que encontrar a la persona aunque la pregunta no se marcara como sensible.
 */
export function contactIndexes(
  orgId: { toString(): string },
  fields: FieldDef[],
  values: Record<string, unknown>,
): BlindIndexes | null {
  const indexes: { email?: string[]; phone?: string[] } = {};
  for (const { fieldKey, type } of fields) {
    if ((type !== 'email' && type !== 'phone') || !Object.hasOwn(values, fieldKey)) continue;
    const value = String(values[fieldKey]);
    if (type === 'phone' && !isIndexablePhone(value)) continue;
    const index = blindIndex(orgId, type, value);
    const list = (indexes[type] ??= []);
    if (!list.includes(index)) list.push(index);
  }
  return Object.keys(indexes).length > 0 ? indexes : null;
}
