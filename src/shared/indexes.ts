import { MongoServerError, type CreateIndexesOptions, type IndexSpecification } from 'mongodb';
import { getDb } from './db.js';
import { logger } from './logger.js';

interface IndexDefinition {
  collection: string;
  key: IndexSpecification;
  options?: CreateIndexesOptions;
}

const unique: CreateIndexesOptions = { unique: true };

const INDEXES: IndexDefinition[] = [
  { collection: 'responses', key: { orgId: 1, formId: 1, version: 1, submittedAt: 1 } },
  { collection: 'responses', key: { orgId: 1, 'sensitive._bi.email': 1 } },
  { collection: 'responses', key: { orgId: 1, 'sensitive._bi.phone': 1 } },
  { collection: 'responses', key: { orgId: 1, submittedAt: 1 } },
  { collection: 'responses', key: { orgId: 1, formId: 1, fingerprintHash: 1, submittedAt: 1 } },
  // Estadísticas de plataforma: rango de fechas sin filtrar por org.
  { collection: 'responses', key: { submittedAt: 1 } },
  { collection: 'forms', key: { slug: 1 }, options: unique },
  { collection: 'form_versions', key: { formId: 1, version: 1 }, options: unique },
  { collection: 'invites', key: { tokenHash: 1 }, options: unique },
  { collection: 'audit_log', key: { orgId: 1, at: 1 } },
  { collection: 'users', key: { email: 1 }, options: unique },
  { collection: 'memberships', key: { orgId: 1, userId: 1 }, options: unique },
  // El login busca las membresías por usuario, antes de conocer la org.
  { collection: 'memberships', key: { userId: 1 } },
  { collection: 'platform_users', key: { email: 1 }, options: unique },
  {
    collection: 'orgs',
    key: { contactEmail: 1 },
    options: { unique: true, partialFilterExpression: { status: 'pending' } },
  },
  { collection: 'segments', key: { orgId: 1, formId: 1 } },
  { collection: 'templates', key: { industry: 1 } },
  { collection: 'api_keys', key: { hash: 1 }, options: unique },
  { collection: 'api_keys', key: { orgId: 1, createdAt: -1 } },
];

/**
 * Índices de la base. Idempotente. Un índice que falla (p. ej. duplicados previos) no impide
 * crear los demás.
 */
export async function ensureIndexes(): Promise<void> {
  const db = await getDb();
  const results = await Promise.allSettled(
    INDEXES.map(({ collection, key, options }) =>
      db.collection(collection).createIndex(key, options),
    ),
  );
  // Sin el mensaje de Mongo: el de clave duplicada incluye el valor (p. ej. un email).
  const failed = results.flatMap((result, i) => {
    const index = INDEXES[i];
    if (result.status === 'fulfilled' || !index) return [];
    const reason: unknown = result.reason;
    const code = reason instanceof MongoServerError ? String(reason.code) : 'desconocido';
    return [`${index.collection} ${JSON.stringify(index.key)} (código ${code})`];
  });
  if (failed.length > 0) throw new Error(`No se pudieron crear índices: ${failed.join('; ')}`);
}

let startup: Promise<void> | undefined;

/** Para el arranque: una sola vez por proceso y nunca rechaza. */
export function ensureIndexesOnStartup(): Promise<void> {
  startup ??= ensureIndexes().catch((error: unknown) => {
    logger.error({ err: error }, 'Fallo al crear los índices');
  });
  return startup;
}
