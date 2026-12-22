import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { env } from '../../config/env.js';
import { AppError } from '../errors.js';

// Envelope encryption: cada org tiene su DEK, guardada cifrada con la KEK del entorno.
// Formato del cifrado: `v1.<iv>.<tag>.<ct>` en base64url (AES-256-GCM).

const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

const decryptionFailed = () =>
  new AppError(500, 'DECRYPTION_FAILED', 'No se pudo descifrar el dato');

/** El valor debe ser serializable a JSON (una fecha vuelve como string). */
export function encryptValue(key: Buffer, value: unknown): string {
  const json = JSON.stringify(value) as string | undefined;
  if (json === undefined) {
    throw new AppError(500, 'ENCRYPTION_FAILED', 'El valor no se puede cifrar');
  }
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
  const ciphertext = Buffer.concat([cipher.update(json, 'utf8'), cipher.final()]);
  return ['v1', ...[iv, cipher.getAuthTag(), ciphertext].map((b) => b.toString('base64url'))].join(
    '.',
  );
}

export function decryptValue(key: Buffer, payload: string): unknown {
  const [version, iv, tag, ciphertext, ...rest] = payload.split('.');
  if (version !== 'v1' || !iv || !tag || ciphertext === undefined || rest.length > 0) {
    throw decryptionFailed();
  }
  try {
    const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(iv, 'base64url'), {
      authTagLength: TAG_BYTES,
    });
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    const json = Buffer.concat([
      decipher.update(Buffer.from(ciphertext, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
    return JSON.parse(json) as unknown;
  } catch {
    // Sin la causa: los errores de `JSON.parse` incluyen parte del texto.
    throw decryptionFailed();
  }
}

/** `KEK_VERSION` es la de `KEK_CURRENT`; `KEK_PREVIOUS` es la inmediatamente anterior. */
function kekFor(version: number): Buffer {
  let encoded: string | undefined;
  if (version === env.KEK_VERSION) encoded = env.KEK_CURRENT;
  else if (version === env.KEK_VERSION - 1) encoded = env.KEK_PREVIOUS;
  if (encoded === undefined) {
    throw new AppError(500, 'KEK_UNAVAILABLE', 'No está la clave de cifrado de esa versión');
  }
  return Buffer.from(encoded, 'base64');
}

/** Cifra con la KEK actual; guarda `kekVersion` junto al resultado. */
export function sealWithKek(value: unknown): { payload: string; kekVersion: number } {
  const kekVersion = env.KEK_VERSION;
  return { payload: encryptValue(kekFor(kekVersion), value), kekVersion };
}

export function openWithKek(payload: string, kekVersion: number): unknown {
  return decryptValue(kekFor(kekVersion), payload);
}

export function generateOrgDek(): { encryptedDek: string; kekVersion: number } {
  const { payload, kekVersion } = sealWithKek(randomBytes(KEY_BYTES).toString('base64'));
  return { encryptedDek: payload, kekVersion };
}

export interface OrgKeyHolder {
  _id: { toString(): string };
  encryptedDek?: string;
  kekVersion?: number;
}

// Se guarda `encryptedDek` para no servir una DEK vieja si el documento cambia.
const dekCache = new Map<string, { encryptedDek: string; dek: Buffer }>();

/** El Buffer está en caché: no modificarlo. */
export function getOrgDek(org: OrgKeyHolder): Buffer {
  const { encryptedDek, kekVersion } = org;
  if (encryptedDek === undefined || kekVersion === undefined) {
    throw new AppError(500, 'ORG_KEY_MISSING', 'La organización no tiene clave de cifrado');
  }
  const orgId = org._id.toString();
  const cached = dekCache.get(orgId);
  if (cached?.encryptedDek === encryptedDek) return cached.dek;

  const opened = openWithKek(encryptedDek, kekVersion);
  if (typeof opened !== 'string') throw decryptionFailed();
  const dek = Buffer.from(opened, 'base64');
  if (dek.length !== KEY_BYTES) throw decryptionFailed();
  dekCache.set(orgId, { encryptedDek, dek });
  return dek;
}
