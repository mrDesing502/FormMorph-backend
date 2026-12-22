import express, { type Express } from 'express';
import helmet from 'helmet';
import { mcpRouter } from './mcp/server.js';
import { analyticsRouter } from './modules/analytics/routes.js';
import { apiKeysRouter, platformApiKeysRouter } from './modules/apikeys/routes.js';
import { authRouter } from './modules/auth/routes.js';
import { exportsRouter } from './modules/exports/routes.js';
import { formsRouter } from './modules/forms/routes.js';
import { membersRouter } from './modules/members/routes.js';
import { orgsRouter } from './modules/orgs/routes.js';
import { platformRouter } from './modules/platform/routes.js';
import { publicRouter } from './modules/public/routes.js';
import { cronRouter, responsesRouter } from './modules/responses/routes.js';
import { segmentsRouter } from './modules/segments/routes.js';
import { platformTemplatesRouter, templatesRouter } from './modules/templates/routes.js';
import { getDb } from './shared/db.js';
import { logger } from './shared/logger.js';
import { publicCors, restrictedCors } from './shared/middlewares/cors.js';
import { errorHandler, notFoundHandler } from './shared/middlewares/error-handler.js';
import pkg from '../package.json' with { type: 'json' };

export function createApp(): Express {
  const app = express();

  // En Vercel la conexión llega desde su proxy, que pone la IP del cliente en X-Forwarded-For.
  // Un solo salto: `req.ip` es la última entrada, no lo que el cliente anteponga.
  app.set('trust proxy', 1);
  app.use(helmet());
  // Antes del parser: así los errores de body también llevan cabeceras CORS.
  app.use('/v1/public', publicCors());
  app.use(['/v1', '/mcp'], restrictedCors());
  app.use(express.json({ limit: '100kb' }));

  app.get('/', (_req, res) => {
    res.json({ name: 'FormMorph API', version: pkg.version });
  });

  app.get('/health', async (_req, res) => {
    try {
      const db = await getDb();
      await db.command({ ping: 1 });
      res.json({ status: 'ok', db: 'up' });
    } catch (error) {
      logger.error({ err: error }, 'La base de datos no responde');
      res.status(503).json({ status: 'error', db: 'down' });
    }
  });

  app.use('/v1/public', publicRouter());
  app.use('/v1', orgsRouter());
  app.use('/v1', authRouter());
  app.use('/v1', responsesRouter());
  app.use('/v1', analyticsRouter());
  app.use('/v1', segmentsRouter());
  app.use('/v1', exportsRouter());
  app.use('/v1/forms', formsRouter());
  app.use('/v1/members', membersRouter());
  app.use('/v1/templates', templatesRouter());
  app.use('/v1/api-keys', apiKeysRouter());
  app.use('/v1/platform/templates', platformTemplatesRouter());
  app.use('/v1/platform/api-keys', platformApiKeysRouter());
  app.use('/v1/platform', platformRouter());

  app.use('/mcp', mcpRouter());
  app.use('/api/cron', cronRouter());

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
