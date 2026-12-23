/** Migración: completa los blind index de las respuestas guardadas. La app no la importa. */
import type { ObjectId, WithId } from 'mongodb';
import type { BlindIndexKind } from '../../shared/crypto/blind-index.js';
import { findContactVersions, type FormVersion } from '../forms/repository.js';
import { getOrgIds } from '../orgs/service.js';
import { contactIndexes } from './blind-indexes.js';
import {
  setBlindIndexes,
  versionResponsesCursor,
  type BlindIndexes,
  type FormResponse,
} from './repository.js';
import { sensitiveOpener } from './service.js';

const KINDS: readonly BlindIndexKind[] = ['email', 'phone'];

/** Los índices previos se conservan; `null` si no falta ninguno. */
function merge(previous: BlindIndexes, computed: BlindIndexes): BlindIndexes | null {
  const merged: BlindIndexes = { ...previous };
  let changed = false;
  for (const kind of KINDS) {
    const before = [previous[kind] ?? []].flat();
    const all = [...new Set([...before, ...[computed[kind] ?? []].flat()])];
    if (all.length === before.length) continue;
    merged[kind] = all;
    changed = true;
  }
  return changed ? merged : null;
}

async function backfillVersion(orgId: ObjectId, version: WithId<FormVersion>) {
  const contacts = version.fields.filter(({ type }) => type === 'email' || type === 'phone');
  // Los valores descifrados solo sirven para calcular el índice: no se guardan ni se muestran.
  const open = contacts.some((field) => field.sensitive)
    ? await sensitiveOpener(orgId.toHexString())
    : () => ({});
  const count = { scanned: 0, updated: 0 };
  const cursor = await versionResponsesCursor(orgId, version.formId, version.version);
  for await (const response of cursor as AsyncIterable<WithId<FormResponse>>) {
    count.scanned += 1;
    const values = { ...response.answers, ...open(response.sensitive) };
    const computed = contactIndexes(orgId, contacts, values);
    if (!computed) continue;
    const previous = response.sensitive['_bi'];
    const merged = merge(typeof previous === 'object' ? previous : {}, computed);
    if (!merged) continue;
    await setBlindIndexes(orgId, response._id, merged);
    count.updated += 1;
  }
  return count;
}

/** Se puede repetir: solo escribe en las respuestas a las que les falta algún índice. */
export async function backfillBlindIndexes(): Promise<{ scanned: number; updated: number }> {
  const total = { scanned: 0, updated: 0 };
  for (const orgId of await getOrgIds()) {
    for (const version of await findContactVersions(orgId)) {
      const { scanned, updated } = await backfillVersion(orgId, version);
      total.scanned += scanned;
      total.updated += updated;
    }
  }
  return total;
}
