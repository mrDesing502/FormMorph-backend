import type { Request, RequestHandler } from 'express';
import { z } from 'zod';
import { unauthorized } from '../../shared/errors.js';
import { getVersion, listVersions, publish } from './publish.service.js';
import { createFormSchema, draftSchema, listFormsSchema, updateFormSchema } from './schemas.js';
import { archiveForm, createForm, getForm, listForms, patchForm, saveDraft } from './service.js';

const paramsSchema = z.object({ id: z.string() });
const versionParamsSchema = z.object({ v: z.string() });

function orgId(req: Request): string {
  if (!req.ctx?.orgId) throw unauthorized();
  return req.ctx.orgId;
}

function userId(req: Request): string {
  if (!req.ctx) throw unauthorized();
  return req.ctx.userId;
}

const formId = (req: Request) => paramsSchema.parse(req.params).id;

export const postForm: RequestHandler = async (req, res) => {
  const input = createFormSchema.parse(req.body ?? {});
  res.status(201).json(await createForm(orgId(req), input));
};

export const getForms: RequestHandler = async (req, res) => {
  res.json(await listForms(orgId(req), listFormsSchema.parse(req.query)));
};

export const getFormById: RequestHandler = async (req, res) => {
  res.json(await getForm(orgId(req), formId(req)));
};

export const putDraft: RequestHandler = async (req, res) => {
  const draft = draftSchema.parse(req.body ?? {});
  res.json(await saveDraft(orgId(req), formId(req), draft));
};

export const patchFormById: RequestHandler = async (req, res) => {
  const input = updateFormSchema.parse(req.body ?? {});
  res.json(await patchForm(orgId(req), formId(req), input));
};

export const postArchive: RequestHandler = async (req, res) => {
  res.json(await archiveForm(orgId(req), formId(req)));
};

export const postPublish: RequestHandler = async (req, res) => {
  res.status(201).json(await publish(orgId(req), formId(req), userId(req)));
};

export const getVersions: RequestHandler = async (req, res) => {
  res.json(await listVersions(orgId(req), formId(req), listFormsSchema.parse(req.query)));
};

export const getVersionByNumber: RequestHandler = async (req, res) => {
  const { v } = versionParamsSchema.parse(req.params);
  res.json(await getVersion(orgId(req), formId(req), v));
};
