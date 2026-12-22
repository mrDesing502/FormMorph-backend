import type { FieldDef } from './field-types.js';

function propertySchema(field: FieldDef): object {
  switch (field.type) {
    case 'short_text':
    case 'long_text':
    case 'phone':
      return { type: 'string' };
    case 'email':
      return { type: 'string', format: 'email' };
    case 'date':
      return { type: 'string', format: 'date' };
    case 'yes_no':
      return { type: 'boolean' };
    case 'number':
      return {
        type: 'number',
        ...(field.min === undefined ? {} : { minimum: field.min }),
        ...(field.max === undefined ? {} : { maximum: field.max }),
      };
    case 'scale':
      return { type: 'integer', minimum: field.min, maximum: field.max };
    case 'nps':
      return { type: 'integer', minimum: 0, maximum: 10 };
    case 'single_choice':
      return { type: 'string', enum: field.options };
    case 'multi_choice':
      return { type: 'array', items: { type: 'string', enum: field.options }, uniqueItems: true };
  }
}

/** Ninguna propiedad es obligatoria: eso lo decide el evaluador de condiciones en cada envío. */
export function buildJsonSchema(fields: FieldDef[]): object {
  return {
    type: 'object',
    properties: Object.fromEntries(fields.map((field) => [field.fieldKey, propertySchema(field)])),
    additionalProperties: false,
  };
}
