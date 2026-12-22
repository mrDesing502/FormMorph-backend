import type { RequestHandler } from 'express';
import { slugParamsSchema, submitSchema } from './schemas.js';
import { getPublicForm, submitResponse } from './service.js';

export const getFormBySlug: RequestHandler = async (req, res) => {
  res.json(await getPublicForm(slugParamsSchema.parse(req.params).slug));
};

export const postResponse: RequestHandler = async (req, res) => {
  const { slug } = slugParamsSchema.parse(req.params);
  const input = submitSchema.parse(req.body ?? {});
  const client = { ip: req.ip ?? 'unknown', userAgent: req.get('user-agent') ?? '' };
  res.status(201).json(await submitResponse(slug, input, client));
};
