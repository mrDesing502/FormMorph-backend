import type { Request, RequestHandler } from 'express';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { AppError } from '../errors.js';
import { logger } from '../logger.js';

export interface RateLimitOptions {
  /** Prefijo de la clave en Redis: dos limitadores con el mismo nombre comparten contador. */
  name: string;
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

/** Peticiones en la ventana actual (incluida esta) y milisegundos que le quedan. */
interface Hit {
  count: number;
  ttlMs: number;
}

type Store = (id: string) => Hit | Promise<Hit>;

function memoryStore(windowMs: number): (id: string) => Hit {
  const windows = new Map<string, { count: number; resetAt: number }>();
  let nextSweep = 0;

  return (id) => {
    const now = Date.now();
    if (now >= nextSweep) {
      for (const [key, window] of windows) {
        if (window.resetAt <= now) windows.delete(key);
      }
      nextSweep = now + windowMs;
    }

    let window = windows.get(id);
    if (!window || window.resetAt <= now) {
      window = { count: 0, resetAt: now + windowMs };
      windows.set(id, window);
    }
    window.count += 1;
    return { count: window.count, ttlMs: window.resetAt - now };
  };
}

const UPSTASH_TIMEOUT_MS = 1000;

// Respuesta de INCR, PEXPIRE y PTTL; un comando con `{ error }` no valida.
const upstashSchema = z.tuple([
  z.object({ result: z.number().int() }),
  z.object({ result: z.number() }),
  z.object({ result: z.number() }),
]);

/** Ventana fija compartida entre instancias; si Upstash falla, cuenta en memoria (fail-open). */
function upstashStore(url: string, token: string, name: string, windowMs: number): Store {
  const fallback = memoryStore(windowMs);
  const endpoint = `${url.replace(/\/+$/, '')}/multi-exec`;

  return async (id) => {
    // Hash: Upstash no guarda IP ni email en claro.
    const key = `rl:${name}:${createHash('sha256').update(id).digest('base64url')}`;
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify([
          ['INCR', key],
          ['PEXPIRE', key, windowMs, 'NX'],
          ['PTTL', key],
        ]),
        signal: AbortSignal.timeout(UPSTASH_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const [incr, , pttl] = upstashSchema.parse(await response.json());
      return { count: incr.result, ttlMs: pttl.result > 0 ? pttl.result : windowMs };
    } catch (error) {
      // Solo el tipo de error: el mensaje de fetch puede incluir la URL.
      const reason = error instanceof Error ? error.name : 'Unknown';
      logger.warn({ limiter: name, reason }, 'Upstash no responde; rate limit en memoria');
      return fallback(id);
    }
  };
}

/**
 * Ventana fija. Con Upstash configurado el contador es compartido (en serverless no se comparte memoria);
 * sin él, cada llamada tiene un contador en memoria independiente.
 */
export function rateLimit({
  name,
  windowMs,
  max,
  key = (req) => req.ip ?? 'unknown',
}: RateLimitOptions): RequestHandler {
  const { UPSTASH_REDIS_REST_URL: url, UPSTASH_REDIS_REST_TOKEN: token } = env;
  const hit: Store =
    url && token ? upstashStore(url, token, name, windowMs) : memoryStore(windowMs);

  return async (req, res, next) => {
    const { count, ttlMs } = await hit(key(req));
    if (count > max) {
      res.set('Retry-After', String(Math.ceil(ttlMs / 1000)));
      throw new AppError(429, 'RATE_LIMITED', 'Demasiadas peticiones, intenta más tarde');
    }
    next();
  };
}
