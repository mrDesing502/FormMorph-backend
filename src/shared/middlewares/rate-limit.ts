import type { Request, RequestHandler } from 'express';
import { z } from 'zod';
import { AppError } from '../errors.js';

export interface RateLimitOptions {
  windowMs: number;
  max: number;
  key?: (req: Request) => string;
}

const emailBodySchema = z.object({ email: z.string() });

/** Clave IP + email para endpoints que comprueban contraseñas. */
export function ipEmailKey(req: Request): string {
  const body = emailBodySchema.safeParse(req.body);
  const email = body.success ? body.data.email.trim().toLowerCase().slice(0, 254) : '';
  return `${req.ip ?? 'unknown'}|${email}`;
}

interface Window {
  count: number;
  resetAt: number;
}

/**
 * Ventana fija en memoria; cada llamada crea un contador independiente.
 * En la Tarea 8.2 el almacén pasa a Upstash sin cambiar esta firma (en serverless no se comparte memoria).
 */
export function rateLimit({
  windowMs,
  max,
  key = (req) => req.ip ?? 'unknown',
}: RateLimitOptions): RequestHandler {
  const windows = new Map<string, Window>();
  let nextSweep = 0;

  return (req, res, next) => {
    const now = Date.now();
    if (now >= nextSweep) {
      for (const [id, window] of windows) {
        if (window.resetAt <= now) windows.delete(id);
      }
      nextSweep = now + windowMs;
    }

    const id = key(req);
    let window = windows.get(id);
    if (!window || window.resetAt <= now) {
      window = { count: 0, resetAt: now + windowMs };
      windows.set(id, window);
    }
    window.count += 1;

    if (window.count > max) {
      res.set('Retry-After', String(Math.ceil((window.resetAt - now) / 1000)));
      throw new AppError(429, 'RATE_LIMITED', 'Demasiadas peticiones, intenta más tarde');
    }
    next();
  };
}
