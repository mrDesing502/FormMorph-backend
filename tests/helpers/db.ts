import { MongoMemoryServer } from 'mongodb-memory-server';
import { getDb, setMongoUri } from '../../src/shared/db.js';

let server: MongoMemoryServer | undefined;

export async function startTestDb(): Promise<void> {
  server = await MongoMemoryServer.create();
  await setMongoUri(server.getUri());
}

export async function stopTestDb(): Promise<void> {
  await setMongoUri(undefined);
  await server?.stop();
  server = undefined;
}

/** Vacía las colecciones sin borrar sus índices. */
export async function clearDb(): Promise<void> {
  if (!server) throw new Error('clearDb() requiere startTestDb()');
  const db = await getDb();
  const collections = await db.collections();
  await Promise.all(collections.map((collection) => collection.deleteMany({})));
}
