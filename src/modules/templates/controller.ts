import type { Request, RequestHandler } from 'express';
import { z } from 'zod';
import { unauthorized } from '../../shared/errors.js';
import { listTemplatesSchema, templateSchema } from './schemas.js';
import {
  cloneTemplate,
  createTemplate,
  listTemplates,
  removeTemplate,
  updateTemplate,
} from './service.js';

const paramsSchema = z.object({ id: z.string() });

const templateId = (req: Request) => paramsSchema.parse(req.params).id;

export const postTemplate: RequestHandler = async (req, res) => {
  res.status(201).json(await createTemplate(templateSchema.parse(req.body ?? {})));
};

export const putTemplate: RequestHandler = async (req, res) => {
  const input = templateSchema.parse(req.body ?? {});
  res.json(await updateTemplate(templateId(req), input));
};

export const deleteTemplateById: RequestHandler = async (req, res) => {
  await removeTemplate(templateId(req));
  res.status(204).end();
};

export const getTemplates: RequestHandler = async (req, res) => {
  res.json(await listTemplates(listTemplatesSchema.parse(req.query)));
};

export const postClone: RequestHandler = async (req, res) => {
  if (!req.ctx?.orgId) throw unauthorized();
  res.status(201).json(await cloneTemplate(req.ctx.orgId, templateId(req)));
};
