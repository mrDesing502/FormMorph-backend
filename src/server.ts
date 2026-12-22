import { z } from 'zod';
import { createApp } from './app.js';
import { closeDb } from './shared/db.js';
import { ensureIndexesOnStartup } from './shared/indexes.js';
import { logger } from './shared/logger.js';

const port = z.coerce.number().int().positive().default(3000).parse(process.env.PORT);

const server = createApp().listen(port, (error) => {
  if (error) throw error;
  logger.info(`Servidor en http://localhost:${port}`);
});

void ensureIndexesOnStartup();

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.close(() => void closeDb().finally(() => process.exit(0)));
  });
}
