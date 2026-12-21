export class AppError extends Error {
  override readonly name = 'AppError';

  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (message = 'Petición inválida', details?: unknown, code = 'BAD_REQUEST') =>
  new AppError(400, code, message, details);

export const unauthorized = (message = 'No autenticado', code = 'UNAUTHORIZED') =>
  new AppError(401, code, message);

export const forbidden = (message = 'No autorizado', code = 'FORBIDDEN') =>
  new AppError(403, code, message);

export const notFound = (message = 'Recurso no encontrado', code = 'NOT_FOUND') =>
  new AppError(404, code, message);

export const gone = (message = 'El recurso ya no está disponible', code = 'GONE') =>
  new AppError(410, code, message);
