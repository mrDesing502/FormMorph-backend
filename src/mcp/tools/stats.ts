import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { statsQuerySchema } from '../../modules/analytics/schemas.js';
import { parseSegment } from '../../modules/analytics/segment-to-match.js';
import { getFormStats } from '../../modules/analytics/service.js';
import type { RequestContext } from '../../shared/context.js';
import { orgIdOf, runTool } from './result.js';

const statsInput = statsQuerySchema.extend({
  formId: z.string(),
  segment: z
    .record(z.string(), z.unknown())
    .optional()
    .describe('Condición: { fieldKey, op, value? } | { all: [...] } | { any: [...] }'),
});

export function registerStatsTools(server: McpServer, ctx: RequestContext): void {
  server.registerTool(
    'get_stats',
    { description: 'Estadísticas de un formulario', inputSchema: statsInput },
    ({ formId, segment, ...query }) =>
      runTool(ctx, 'stats:read', () =>
        getFormStats(orgIdOf(ctx), formId, {
          ...query,
          segment: segment === undefined ? undefined : parseSegment(segment),
        }),
      ),
  );
}
