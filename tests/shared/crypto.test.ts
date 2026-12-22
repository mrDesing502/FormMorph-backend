import { randomBytes } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { afterEach, describe, expect, it } from 'vitest';
import { env } from '../../src/config/env.js';
import { blindIndex } from '../../src/shared/crypto/blind-index.js';
import {
  decryptValue,
  encryptValue,
  generateOrgDek,
  getOrgDek,
} from '../../src/shared/crypto/envelope.js';

const original = { ...env };
afterEach(() => {
  Object.assign(env, original);
});

const newOrg = () => ({ _id: new ObjectId(), ...generateOrgDek() });

/** Cambia un byte de la parte `index` de `v1.<iv>.<tag>.<ct>`. */
function tamper(payload: string, index: number): string {
  const parts = payload.split('.');
  const bytes = Buffer.from(parts[index] ?? '', 'base64url');
  bytes[0] = (bytes[0] ?? 0) ^ 1;
  parts[index] = bytes.toString('base64url');
  return parts.join('.');
}

const failed = expect.objectContaining({ code: 'DECRYPTION_FAILED' }) as Error;

describe('encryptValue / decryptValue', () => {
  const dek = randomBytes(32);

  it('ida y vuelta, con IV distinto en cada cifrado', () => {
    for (const value of ['ana@example.com', 42, false, null, '', ['a', 'b'], { a: 1 }]) {
      expect(decryptValue(dek, encryptValue(dek, value))).toEqual(value);
    }
    const first = encryptValue(dek, 'igual');
    expect(first).toMatch(/^v1\.[\w-]{16}\.[\w-]{22}\.[\w-]+$/);
    expect(encryptValue(dek, 'igual')).not.toBe(first);
  });

  it('tag, IV o texto alterados, tag truncado u otra clave → error', () => {
    const payload = encryptValue(dek, 'secreto');
    for (const index of [1, 2, 3]) {
      expect(() => decryptValue(dek, tamper(payload, index))).toThrow(failed);
    }
    const [v, iv, tag = '', ct] = payload.split('.');
    const short = Buffer.from(tag, 'base64url').subarray(0, 4).toString('base64url');
    expect(() => decryptValue(dek, [v, iv, short, ct].join('.'))).toThrow(failed);
    expect(() => decryptValue(dek, 'no-es-un-payload')).toThrow(failed);
    expect(() => decryptValue(randomBytes(32), payload)).toThrow(failed);
  });
});

describe('DEK de la organización', () => {
  it('genera una DEK de 32 bytes, cifrada con la KEK actual', () => {
    const org = newOrg();
    const dek = getOrgDek(org);

    expect(dek).toHaveLength(32);
    expect(org.kekVersion).toBe(env.KEK_VERSION);
    expect(org.encryptedDek).not.toContain(dek.toString('base64url'));
    expect(getOrgDek(org)).toBe(dek);
    expect(getOrgDek(newOrg()).equals(dek)).toBe(false);
  });

  it('una DEK cifrada con la KEK previa sigue descifrándose', () => {
    const org = newOrg();
    const dek = getOrgDek(org);
    env.KEK_PREVIOUS = env.KEK_CURRENT;
    env.KEK_CURRENT = randomBytes(32).toString('base64');
    env.KEK_VERSION = org.kekVersion + 1;

    // Otro `_id` para no leer la caché.
    expect(getOrgDek({ ...org, _id: new ObjectId() }).equals(dek)).toBe(true);
    expect(newOrg().kekVersion).toBe(org.kekVersion + 1);
  });

  it('sin la KEK de su versión o sin DEK → error', () => {
    const org = newOrg();
    env.KEK_VERSION = org.kekVersion + 2;

    expect(() => getOrgDek(org)).toThrow(
      expect.objectContaining({ code: 'KEK_UNAVAILABLE' }) as Error,
    );
    expect(() => getOrgDek({ _id: new ObjectId() })).toThrow(
      expect.objectContaining({ code: 'ORG_KEY_MISSING' }) as Error,
    );
  });
});

describe('blindIndex', () => {
  const org = new ObjectId();

  it('el mismo email o teléfono con distinto formato da el mismo índice', () => {
    expect(blindIndex(org, 'email', ' Ana@Example.COM ')).toBe(
      blindIndex(org.toHexString(), 'email', 'ana@example.com'),
    );
    const phone = blindIndex(org, 'phone', '+502 5555-1234');
    expect(blindIndex(org, 'phone', '5555 1234')).toBe(phone);
    expect(blindIndex(org, 'phone', '(502) 55551234')).toBe(phone);
    expect(blindIndex(org, 'phone', '+52 5555-1234')).not.toBe(phone);
  });

  it('cambia con la organización, el tipo y la clave', () => {
    const index = blindIndex(org, 'email', 'ana@example.com');
    expect(index).not.toContain('ana');
    expect(blindIndex(new ObjectId(), 'email', 'ana@example.com')).not.toBe(index);
    expect(blindIndex(org, 'phone', '55551234')).not.toBe(blindIndex(org, 'email', '50255551234'));
    env.BLIND_INDEX_KEY = randomBytes(32).toString('base64');
    expect(blindIndex(org, 'email', 'ana@example.com')).not.toBe(index);
  });

  it('un valor sin contenido → 400', () => {
    expect(() => blindIndex(org, 'phone', 'sin número')).toThrow(
      expect.objectContaining({ status: 400 }) as Error,
    );
  });
});
