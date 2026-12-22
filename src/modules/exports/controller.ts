import type { RequestHandler } from 'express';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';
import { unauthorized } from '../../shared/errors.js';
import { logger } from '../../shared/logger.js';
import { parseSegment } from '../analytics/segment-to-match.js';
import { exportContactsSchema } from './schemas.js';
import { exportContacts } from './service.js';

const paramsSchema = z.object({ id: z.string() });

export const postContactsExport: RequestHandler = async (req, res) => {
  const { orgId, userId } = req.ctx ?? {};
  if (!orgId || !userId) throw unauthorized();
  const { id } = paramsSchema.parse(req.params);
  const { segment, version } = exportContactsSchema.parse(req.body ?? {});
  const file = await exportContacts(orgId, userId, id, {
    version,
    segment: segment === undefined ? undefined : parseSegment(segment),
  });

  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="${file.filename}"`);
  res.set('Cache-Control', 'no-store');
  try {
    await pipeline(Readable.from(file.lines), res);
  } catch (error) {
    // Ya no se puede responder con JSON: `pipeline` corta la conexión y el archivo queda incompleto.
    logger.error({ err: error }, 'Exportación interrumpida');
  }
};
