import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Router, type RequestHandler } from 'express';
import type { RequestContext } from '../shared/context.js';
import { AppError, unauthorized } from '../shared/errors.js';
import { requireApiKey } from '../shared/middlewares/api-key.js';
import { registerFormTools } from './tools/forms.js';
import { registerPlatformTools } from './tools/platform.js';
import { registerResponseTools } from './tools/responses.js';
import { registerStatsTools } from './tools/stats.js';

/** Solo se registran los tools del tipo de key; el scope se comprueba al llamar cada uno. */
function buildServer(ctx: RequestContext): McpServer {
  const server = new McpServer({ name: 'formmorph', version: '0.1.0' });
  if (ctx.kind === 'platform') {
    registerPlatformTools(server, ctx);
  } else {
    registerFormTools(server, ctx);
    registerStatsTools(server, ctx);
    registerResponseTools(server, ctx);
  }
  return server;
}

// Sin estado: servidor y transporte nuevos en cada petición (no hay memoria compartida en Vercel).
const handlePost: RequestHandler = async (req, res) => {
  if (!req.ctx) throw unauthorized();
  const server = buildServer(req.ctx);
  // Sin `sessionIdGenerator`: modo sin estado.
  const transport = new StreamableHTTPServerTransport({ enableJsonResponse: true });
  res.on('close', () => void server.close());
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
};

// Sin sesiones no hay stream que abrir (GET) ni sesión que cerrar (DELETE).
const methodNotAllowed: RequestHandler = (_req, res) => {
  res.set('Allow', 'POST');
  throw new AppError(405, 'METHOD_NOT_ALLOWED', 'Método no permitido');
};

export function mcpRouter(): Router {
  const router = Router();
  router.use(requireApiKey());
  router.post('/', handlePost);
  router.all('/', methodNotAllowed);
  return router;
}
