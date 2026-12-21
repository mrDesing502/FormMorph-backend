import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';

// Parámetros recomendados por OWASP para scrypt (32 MiB por hash).
const PARAMS = { N: 2 ** 15, r: 8, p: 3 };
const SALT_BYTES = 16;
const KEY_BYTES = 32;
// Techo de memoria: un hash manipulado con parámetros enormes falla en vez de agotar el proceso.
const MAX_MEM = 64 * 1024 * 1024;
const MAX_P = 16;

const HASH_PATTERN = /^scrypt\$(\d{1,7})\$(\d{1,3})\$(\d{1,3})\$([\w-]+)\$([\w-]+)$/;

function deriveKey(plain: string, salt: Buffer, options: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(plain, salt, KEY_BYTES, { ...options, maxmem: MAX_MEM }, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export async function hashPassword(plain: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await deriveKey(plain, salt, PARAMS);
  const { N, r, p } = PARAMS;
  return ['scrypt', N, r, p, salt.toString('base64url'), key.toString('base64url')].join('$');
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  const match = HASH_PATTERN.exec(hash);
  if (!match) return false;

  const [, N, r, p, saltText = '', keyText = ''] = match;
  const salt = Buffer.from(saltText, 'base64url');
  const expected = Buffer.from(keyText, 'base64url');
  if (salt.length !== SALT_BYTES || expected.length !== KEY_BYTES || Number(p) > MAX_P) return false;

  try {
    const key = await deriveKey(plain, salt, { N: Number(N), r: Number(r), p: Number(p) });
    return timingSafeEqual(key, expected);
  } catch {
    // Parámetros que scrypt rechaza: el hash está mal formado.
    return false;
  }
}
