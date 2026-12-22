import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { listResponsesSchema } from '../../modules/responses/schemas.js';
import { listResponses } from '../../modules/responses/service.js';
import type { RequestContext } from '../../shared/context.js';
import { orgIdOf, runTool } from './result.js';

const listInput = listResponsesSchema.extend({ formId: z.string() });

export function registerResponseTools(server: McpServer, ctx: RequestContext): void {
  server.registerTool(
    'list_responses',
    {
      description: 'Lista respuestas de un formulario, sin campos sensibles',
      inputSchema: listInput,
    },
    ({ formId, ...query }) =>
      runTool(ctx, 'responses:read', () => listResponses(orgIdOf(ctx), formId, query)),
  );
}
