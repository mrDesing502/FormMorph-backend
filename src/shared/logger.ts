import { pino } from 'pino';
import { env } from '../config/env.js';

export const logger = pino({
  level: env.NODE_ENV === 'test' ? 'silent' : 'info',
  redact: {
    // `*.x` cubre un nivel de anidado; las claves sueltas cubren la raíz.
    paths: [
      'req.headers.authorization',
      'password',
      '*.password',
      'sensitive',
      '*.sensitive',
      'token',
      '*.token',
    ],
    censor: '[REDACTED]',
  },
});
