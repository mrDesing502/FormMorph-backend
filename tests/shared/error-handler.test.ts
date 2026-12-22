import { afterEach, describe, expect, it, vi } from 'vitest';
import { logger } from '../../src/shared/logger.js';
import { toAppError } from '../../src/shared/middlewares/error-handler.js';

afterEach(() => vi.restoreAllMocks());

describe('toAppError: URIError', () => {
  it('un URIError propio del código es un 500 y queda registrado', () => {
    const log = vi.spyOn(logger, 'error');
    expect(toAppError(new URIError('URI malformed'))).toMatchObject({ status: 500 });
    expect(log).toHaveBeenCalledOnce();
  });

  it('el del router (status 400) es un 400 sin registrar', () => {
    const log = vi.spyOn(logger, 'error');
    const error = Object.assign(new URIError("Failed to decode param 'x%'"), { status: 400 });
    expect(toAppError(error)).toMatchObject({ status: 400, code: 'BAD_REQUEST' });
    expect(log).not.toHaveBeenCalled();
  });
});
