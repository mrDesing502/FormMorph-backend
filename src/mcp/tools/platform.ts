import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { listOrgsSchema } from '../../modules/platform/schemas.js';
import { approveOrg, getOrgs, suspendOrg } from '../../modules/platform/service.js';
import { getPlatformStats } from '../../modules/platform/stats.service.js';
import type { RequestContext } from '../../shared/context.js';
import { runTool } from './result.js';

const orgInput = z.object({ orgId: z.string() });

export function registerPlatformTools(server: McpServer, ctx: RequestContext): void {
  server.registerTool(
    'list_pending_orgs',
    {
      description: 'Lista las organizaciones pendientes de aprobación',
      inputSchema: listOrgsSchema.omit({ status: true }),
    },
    (query) => runTool(ctx, 'platform:admin', () => getOrgs({ ...query, status: 'pending' })),
  );

  server.registerTool(
    'approve_org',
    {
      description: 'Aprueba una organización y devuelve el link de activación del owner',
      inputSchema: orgInput,
    },
    ({ orgId }) => runTool(ctx, 'platform:admin', () => approveOrg(ctx.userId, orgId)),
  );

  server.registerTool(
    'suspend_org',
    { description: 'Suspende una organización activa', inputSchema: orgInput },
    ({ orgId }) => runTool(ctx, 'platform:admin', () => suspendOrg(ctx.userId, orgId)),
  );

  server.registerTool(
    'platform_stats',
    { description: 'Estadísticas de la plataforma' },
    () => runTool(ctx, 'platform:admin', () => getPlatformStats()),
  );
}
