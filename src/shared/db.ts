import { MongoClient, MongoServerError, type Db } from 'mongodb';
import { env } from '../config/env.js';

interface MongoCache {
  client?: Promise<MongoClient> | undefined;
  uriOverride?: string | undefined;
}

// En globalThis para reutilizar la conexión entre invocaciones de la Function.
const globalForMongo = globalThis as typeof globalThis & { formmorphMongo?: MongoCache };
const cache: MongoCache = (globalForMongo.formmorphMongo ??= {});

/** Violación de un índice único (E11000). */
export const isDuplicateKeyError = (error: unknown): boolean =>
  error instanceof MongoServerError && error.code === 11000;

export async function getDb(): Promise<Db> {
  cache.client ??= new MongoClient(cache.uriOverride ?? env.MONGODB_URI, {
    serverSelectionTimeoutMS: 5000,
  })
    .connect()
    .catch((error: unknown) => {
      cache.client = undefined; // permite reintentar en la siguiente petición
      throw error;
    });

  return (await cache.client).db(env.MONGODB_DB);
}

export async function closeDb(): Promise<void> {
  const pending = cache.client;
  cache.client = undefined;
  if (pending) await (await pending).close();
}

/** Solo para tests: apunta a otra base (mongodb-memory-server). Cierra la conexión anterior. */
export async function setMongoUri(uri: string | undefined): Promise<void> {
  await closeDb();
  cache.uriOverride = uri;
}
