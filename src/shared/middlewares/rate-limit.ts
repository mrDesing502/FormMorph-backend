import type { Request, RequestHandler } from 'express';
import { AppError } from '../errors.js';

export interface RateLimitOptions {
  windowMs: number;
  max: number;
  key?: (req: Request) => string;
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
