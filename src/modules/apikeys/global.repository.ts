import { ObjectId, type Collection, type WithId } from 'mongodb';
import { getDb } from '../../shared/db.js';
import type { ApiKey } from './repository.js';

// Sin filtro por organización: keys de plataforma y autenticación (antes de conocer la org).
async function collection(): Promise<Collection<ApiKey>> {
  return (await getDb()).collection<ApiKey>('api_keys');
}

/**
 * Se busca por el SHA-256 en el índice, no comparando secretos en la aplicación: no hace falta
 * `timingSafeEqual`.
 */
export async function findKeyByHash(hash: string): Promise<WithId<ApiKey> | null> {
  return (await collection()).findOne({ hash });
}

export async function touchKey(id: ObjectId, at: Date): Promise<void> {
  await (await collection()).updateOne({ _id: id }, { $set: { lastUsedAt: at } });
}

export async function insertPlatformKey(key: Omit<ApiKey, 'orgId'>): Promise<WithId<ApiKey>> {
  const document = { ...key };
  const { insertedId } = await (await collection()).insertOne(document);
  return { ...document, _id: insertedId };
}

/** Orden por `_id` descendente. Devuelve hasta `limit` documentos anteriores a `cursor`. */
export async function listPlatformKeys(
  cursor: string | undefined,
  limit: number,
): Promise<WithId<ApiKey>[]> {
  const before = cursor === undefined ? {} : { _id: { $lt: new ObjectId(cursor) } };
  return (await collection())
    .find({ kind: 'platform', ...before })
    .sort({ _id: -1 })
    .limit(limit)
    .toArray();
}

export async function platformKeyExists(id: ObjectId): Promise<boolean> {
  const keys = await collection();
  return (await keys.findOne({ _id: id, kind: 'platform' }, { projection: { _id: 1 } })) !== null;
}

/** `true` solo si estaba activa y se revocó ahora. */
export async function revokePlatformKey(id: ObjectId, at: Date): Promise<boolean> {
  const result = await (
    await collection()
  ).updateOne({ _id: id, kind: 'platform', revokedAt: null }, { $set: { revokedAt: at } });
  return result.modifiedCount === 1;
}
