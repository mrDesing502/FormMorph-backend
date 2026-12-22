import {
  ObjectId,
  type Collection,
  type DeleteResult,
  type Document,
  type Filter,
  type FindCursor,
  type FindOptions,
  type OptionalUnlessRequiredId,
  type UpdateFilter,
  type UpdateResult,
  type WithId,
} from 'mongodb';
import { getDb } from '../db.js';
import { badRequest } from '../errors.js';

/** En la base `orgId` siempre es ObjectId; se acepta string porque así llega en el contexto (JWT). */
export type OrgId = ObjectId | string;

export interface PageParams {
  limit?: number | undefined;
  cursor?: string | undefined;
}

export interface Page<T> {
  items: WithId<T>[];
  nextCursor: string | null;
}

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const OBJECT_ID_HEX = /^[0-9a-f]{24}$/i;

// Validación estricta: `new ObjectId(undefined)` generaría un id aleatorio en silencio.
function toOrgId(orgId: OrgId): ObjectId {
  if (orgId instanceof ObjectId) return orgId;
  if (typeof orgId === 'string' && OBJECT_ID_HEX.test(orgId)) return new ObjectId(orgId);
  throw new Error('orgId inválido');
}

const isOrgIdPath = (path: unknown) =>
  typeof path === 'string' && (path === 'orgId' || path.startsWith('orgId.'));

// Cambiar `orgId` es un error de programación: se rechaza en vez de ignorarlo en silencio.
function assertKeepsOrgId(update: object): void {
  if (Array.isArray(update)) throw new Error('updateOne no admite pipelines');
  for (const [operator, fields] of Object.entries(update as Record<string, unknown>)) {
    const entries = Object.entries((fields ?? {}) as Record<string, unknown>);
    const touchesOrgId = entries.some(
      ([path, value]) => isOrgIdPath(path) || (operator === '$rename' && isOrgIdPath(value)),
    );
    if (touchesOrgId) throw new Error('updateOne no puede modificar orgId');
  }
}

/** Acceso a una colección de negocio: todas las operaciones quedan limitadas a una organización. */
export class TenantRepository<T extends Document> {
  constructor(private readonly collectionName: string) {}

  private async collection(): Promise<Collection<T>> {
    return (await getDb()).collection<T>(this.collectionName);
  }

  // `orgId` va al final para sobrescribir el que venga en el filtro.
  private scope(orgId: OrgId, filter: Filter<T>): Filter<T> {
    return { ...filter, orgId: toOrgId(orgId) };
  }

  async find(orgId: OrgId, filter: Filter<T> = {}, options?: FindOptions): Promise<WithId<T>[]> {
    const collection = await this.collection();
    return collection.find(this.scope(orgId, filter), options).toArray();
  }

  async findOne(orgId: OrgId, filter: Filter<T>, options?: FindOptions): Promise<WithId<T> | null> {
    const collection = await this.collection();
    return collection.findOne(this.scope(orgId, filter), options);
  }

  /** Para recorrer muchos documentos por lotes, sin cargarlos todos en memoria. */
  async cursor(
    orgId: OrgId,
    filter: Filter<T>,
    options?: FindOptions,
  ): Promise<FindCursor<WithId<T>>> {
    const collection = await this.collection();
    return collection.find(this.scope(orgId, filter), options);
  }

  /** Cuenta en la base, sin traer documentos. */
  async count(orgId: OrgId, filter: Filter<T> = {}): Promise<number> {
    const collection = await this.collection();
    return collection.countDocuments(this.scope(orgId, filter));
  }

  async insertOne(orgId: OrgId, document: Omit<T, 'orgId'>): Promise<WithId<T>> {
    const scoped = { ...document, orgId: toOrgId(orgId) } as unknown as OptionalUnlessRequiredId<T>;
    const collection = await this.collection();
    const { insertedId } = await collection.insertOne(scoped);
    return { ...scoped, _id: insertedId } as unknown as WithId<T>;
  }

  /** Inserta un lote; devuelve cuántos documentos entraron. */
  async insertMany(orgId: OrgId, documents: Omit<T, 'orgId'>[]): Promise<number> {
    const owner = toOrgId(orgId);
    const scoped = documents.map(
      (document) => ({ ...document, orgId: owner }) as unknown as OptionalUnlessRequiredId<T>,
    );
    const collection = await this.collection();
    return (await collection.insertMany(scoped)).insertedCount;
  }

  async updateOne(orgId: OrgId, filter: Filter<T>, update: UpdateFilter<T>): Promise<UpdateResult<T>> {
    assertKeepsOrgId(update);
    const collection = await this.collection();
    return collection.updateOne(this.scope(orgId, filter), update);
  }

  async deleteMany(orgId: OrgId, filter: Filter<T>): Promise<DeleteResult> {
    const collection = await this.collection();
    return collection.deleteMany(this.scope(orgId, filter));
  }

  /**
   * El `$match` de la organización solo acota la colección propia: un `$lookup` o `$unionWith`
   * del pipeline debe filtrar `orgId` por su cuenta. Nunca pasar etapas que vengan del cliente.
   */
  async aggregate<R extends Document = Document>(
    orgId: OrgId,
    pipeline: Document[],
  ): Promise<R[]> {
    assertSingleCollection(pipeline);
    const collection = await this.collection();
    return collection.aggregate<R>([{ $match: { orgId: toOrgId(orgId) } }, ...pipeline]).toArray();
  }

  /** Orden por `_id` descendente; `cursor` es el último `_id` de la página anterior. */
  async paginate(
    orgId: OrgId,
    filter: Filter<T> = {},
    { limit = DEFAULT_LIMIT, cursor }: PageParams = {},
  ): Promise<Page<T>> {
    if (!Number.isInteger(limit) || limit < 1) throw badRequest('limit inválido');
    if (cursor !== undefined && !OBJECT_ID_HEX.test(cursor)) throw badRequest('cursor inválido');

    const size = Math.min(limit, MAX_LIMIT);
    // `$and` para no pisar una condición sobre `_id` que ya traiga el filtro.
    const paged = (
      cursor === undefined ? filter : { $and: [filter, { _id: { $lt: new ObjectId(cursor) } }] }
    ) as Filter<T>;

    const collection = await this.collection();
    // Se pide uno de más para saber si hay otra página.
    const found = await collection
      .find(this.scope(orgId, paged))
      .sort({ _id: -1 })
      .limit(size + 1)
      .toArray();
    const items = found.slice(0, size);
    const last = found.length > size ? items.at(-1) : undefined;

    return { items, nextCursor: last ? String(last._id) : null };
  }
}

/** Etapas que leen o escriben otras colecciones y se saltarían el filtro por `orgId`. */
const CROSS_COLLECTION_STAGES = new Set(['$lookup', '$unionWith', '$graphLookup', '$out', '$merge']);

function assertSingleCollection(value: unknown): void {
  if (Array.isArray(value)) {
    value.forEach(assertSingleCollection);
    return;
  }
  if (value === null || typeof value !== 'object' || value instanceof ObjectId) return;
  for (const [key, inner] of Object.entries(value)) {
    if (CROSS_COLLECTION_STAGES.has(key)) {
      throw new Error(`TenantRepository.aggregate: etapa ${key} no permitida`);
    }
    assertSingleCollection(inner);
  }
}
