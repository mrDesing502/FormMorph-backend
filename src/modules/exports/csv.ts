/** Excel y compañía ejecutan como fórmula un texto que empieza así. */
const FORMULA_START = /^[=+\-@\t\r]/;

const toText = (value: unknown): string => {
  if (value === undefined || value === null) return '';
  if (Array.isArray(value)) return value.map(toText).join('; ');
  // `typeof` y no `String(value)` a secas: un objeto saldría como `[object Object]`.
  return typeof value === 'string' ? value : JSON.stringify(value);
};

/** Siempre entre comillas: así comas, `;` y saltos de línea no abren celdas nuevas. */
export function csvCell(value: unknown): string {
  const text = toText(value);
  // Un número de verdad (`-5`) no es una fórmula.
  const safe = typeof value !== 'number' && FORMULA_START.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

export const csvRow = (values: unknown[]): string => `${values.map(csvCell).join(',')}\r\n`;
