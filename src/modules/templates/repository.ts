import { ObjectId, type WithId } from 'mongodb';
import { getDb } from '../../shared/db.js';
import { badRequest } from '../../shared/errors.js';
import type { Page, PageParams } from '../../shared/repository/tenant-repository.js';
import type { TemplateInput } from './schemas.js';

/** Colección global: las plantillas no pertenecen a ninguna organización. */
export type Template = TemplateInput & { createdAt: Date; updatedAt: Date };

const MAX_LIMIT = 100;
const OBJECT_ID_HEX = /^[0-9a-f]{24}$/i;

const templates = async () => (await getDb()).collection<Template>('templates');

export async function insertTemplate(template: Template): Promise<WithId<Template>> {
  const { insertedId } = await (await templates()).insertOne({ ...template });
  return { ...template, _id: insertedId };
}

export async function findTemplate(id: ObjectId): Promise<WithId<Template> | null> {
  return (await templates()).findOne({ _id: id });
}

/** Reemplaza el contenido y conserva `createdAt`; `null` si no existe. */
export async function replaceTemplate(
  id: ObjectId,
  input: TemplateInput,
  updatedAt: Date,
): Promise<WithId<Template> | null> {
  return (await templates()).findOneAndUpdate(
    { _id: id },
    {
      $set: { ...input, updatedAt },
      ...(input.description === undefined ? { $unset: { description: '' } } : {}),
    },
    { returnDocument: 'after' },
  );
}

export async function upsertTemplate(input: TemplateInput, now: Date): Promise<void> {
  await (await templates()).updateOne(
    { title: input.title },
    { $set: { ...input, updatedAt: now }, $setOnInsert: { createdAt: now } },
    { upsert: true },
  );
}

/** `false` si no existía. */
export async function deleteTemplate(id: ObjectId): Promise<boolean> {
  return (await (await templates()).deleteOne({ _id: id })).deletedCount === 1;
}

/** Orden por `_id` descendente; `cursor` es el último `_id` de la página anterior. */
export async function pageTemplates(
  industry: string | undefined,
  { limit = 20, cursor }: PageParams,
): Promise<Page<Template>> {
  if (cursor !== undefined && !OBJECT_ID_HEX.test(cursor)) throw badRequest('cursor inválido');

  const size = Math.min(limit, MAX_LIMIT);
  // Se pide uno de más para saber si hay otra página.
  const found = await (await templates())
    .find({
      ...(industry === undefined ? {} : { industry }),
      ...(cursor === undefined ? {} : { _id: { $lt: new ObjectId(cursor) } }),
    })
    .sort({ _id: -1 })
    .limit(size + 1)
    .toArray();
  const items = found.slice(0, size);
  const last = found.length > size ? items.at(-1) : undefined;

  return { items, nextCursor: last ? last._id.toHexString() : null };
}
