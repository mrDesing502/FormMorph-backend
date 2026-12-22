import { createHash, timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';
import { env } from '../../config/env.js';
import { unauthorized } from '../errors.js';

// Se comparan los hashes: `timingSafeEqual` exige el mismo largo y así no se filtra el del secreto.
const digest = (value: string) => createHash('sha256').update(value).digest();

/** Las tareas programadas llegan con `Authorization: Bearer <CRON_SECRET>`. */
export const requireCronSecret: RequestHandler = (req, _res, next) => {
  const expected = digest(`Bearer ${env.CRON_SECRET}`);
  if (!timingSafeEqual(digest(req.headers.authorization ?? ''), expected)) throw unauthorized();
  next();
};
