import type { ErrorRequestHandler, RequestHandler } from 'express';
import { z, ZodError } from 'zod';
import { AppError, badRequest, notFound } from '../errors.js';
import { logger } from '../logger.js';

export const notFoundHandler: RequestHandler = () => {
  throw notFound('Ruta no encontrada');
};

/** Errores de body-parser: traen `type` y un `status` 4xx. */
const bodyErrorSchema = z.object({ type: z.string(), status: z.number().int().min(400).max(499) });

export function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof ZodError) {
    return new AppError(400, 'VALIDATION_ERROR', 'Datos inválidos', z.flattenError(error));
  }

  const bodyError = bodyErrorSchema.safeParse(error);
  if (bodyError.success) {
    const { status } = bodyError.data;
    if (status === 413) return new AppError(413, 'PAYLOAD_TOO_LARGE', 'El cuerpo es demasiado grande');
    return new AppError(status, 'INVALID_BODY', 'No se pudo leer el cuerpo de la petición');
  }

  // Parámetro de ruta mal codificado: el mensaje trae el valor (p. ej. un token), así que no se registra.
  // El `status` lo pone el router; un `URIError` propio del código sigue siendo un 500 registrado.
  if (error instanceof URIError && 'status' in error && error.status === 400) {
    return badRequest('La URL no es válida');
  }

  logger.error({ err: error }, 'Error no controlado');
  return new AppError(500, 'INTERNAL_ERROR', 'Error interno');
}

export const errorHandler: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }

  const { status, code, message, details } = toAppError(error);
  res.status(status).json({
    error: { code, message, ...(details === undefined ? {} : { details }) },
  });
};
