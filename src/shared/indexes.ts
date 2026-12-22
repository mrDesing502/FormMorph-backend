import { getDb } from './db.js';

/** Índices de la base. Idempotente. */
export async function ensureIndexes(): Promise<void> {
  const db = await getDb();
  await db.collection('form_versions').createIndex({ formId: 1, version: 1 }, { unique: true });
}
