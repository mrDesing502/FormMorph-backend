import { ObjectId, type WithId } from 'mongodb';
import { notFound } from '../../shared/errors.js';
import { assertValidFields, createForm } from '../forms/service.js';
import {
  deleteTemplate,
  findTemplate,
  insertTemplate,
  pageTemplates,
  replaceTemplate,
  upsertTemplate,
  type Template,
} from './repository.js';
import { templateSchema, type ListTemplatesQuery, type TemplateInput } from './schemas.js';

const OBJECT_ID_HEX = /^[0-9a-f]{24}$/i;

const templateNotFound = () => notFound('Plantilla no encontrada');

function toObjectId(id: string): ObjectId {
  if (!OBJECT_ID_HEX.test(id)) throw templateNotFound();
  return new ObjectId(id);
}

function toView({ _id, ...template }: WithId<Template>) {
  return { id: _id.toHexString(), ...template };
}

export async function createTemplate(input: TemplateInput) {
  assertValidFields(input.fields);
  const now = new Date();
  return toView(await insertTemplate({ ...input, createdAt: now, updatedAt: now }));
}

export async function updateTemplate(id: string, input: TemplateInput) {
  const _id = toObjectId(id);
  assertValidFields(input.fields);
  const saved = await replaceTemplate(_id, input, new Date());
  if (!saved) throw templateNotFound();
  return toView(saved);
}

export async function removeTemplate(id: string): Promise<void> {
  if (!(await deleteTemplate(toObjectId(id)))) throw templateNotFound();
}

/** Para el seed: crea o actualiza por título, con la misma validación que la API. */
export async function upsertTemplateByTitle(raw: unknown): Promise<void> {
  const input = templateSchema.parse(raw);
  assertValidFields(input.fields);
  await upsertTemplate(input, new Date());
}

export async function listTemplates({ industry, ...page }: ListTemplatesQuery) {
  const { items, nextCursor } = await pageTemplates(industry, page);
  return { items: items.map(toView), nextCursor };
}

/** Crea en la org un formulario en borrador con una copia de la plantilla. */
export async function cloneTemplate(orgId: string, id: string) {
  const template = await findTemplate(toObjectId(id));
  if (!template) throw templateNotFound();
  const { title, fields, settings } = template;
  return createForm(orgId, { title, anonymous: false }, structuredClone({ fields, settings }));
}
