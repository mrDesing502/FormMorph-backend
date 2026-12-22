import { createHmac } from 'node:crypto';
import { env } from '../../config/env.js';
import { badRequest } from '../errors.js';

export type BlindIndexKind = 'email' | 'phone';

const GT_PREFIX = '502';

function normalize(kind: BlindIndexKind, value: string): string {
  if (kind === 'email') return value.replace(/\s+/g, '').toLowerCase();
  const digits = value.replace(/\D/g, '');
  return digits.length === 8 ? `${GT_PREFIX}${digits}` : digits;
}

/** HMAC para buscar por email o teléfono sin descifrar; distinto en cada organización. */
export function blindIndex(
  orgId: { toString(): string },
  kind: BlindIndexKind,
  value: string,
): string {
  const normalized = normalize(kind, value);
  if (normalized === '') throw badRequest('Valor vacío o inválido');
  return createHmac('sha256', Buffer.from(env.BLIND_INDEX_KEY, 'base64'))
    .update(JSON.stringify([orgId.toString(), kind, normalized]))
    .digest('base64url');
}

/** Huella de un dispositivo en un formulario; la IP y el user-agent nunca se guardan en claro. */
export function fingerprint(
  ip: string,
  userAgent: string,
  formId: { toString(): string },
): string {
  return createHmac('sha256', Buffer.from(env.BLIND_INDEX_KEY, 'base64'))
    .update(JSON.stringify(['fingerprint', ip, userAgent, formId.toString()]))
    .digest('base64url');
}
