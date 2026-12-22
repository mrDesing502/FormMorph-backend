import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { Scope } from '../../modules/apikeys/schemas.js';
import type { RequestContext } from '../../shared/context.js';
import { unauthorized } from '../../shared/errors.js';
import { requireScope } from '../../shared/middlewares/api-key.js';
import { toAppError } from '../../shared/middlewares/error-handler.js';

const text = (value: unknown): CallToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(value) }],
});

/**
 * Exige el scope y traduce el resultado. Todo error sale como `isError` con `{ code, message }`:
 * el SDK copiaría el mensaje de cualquier excepción que se le escapara.
 */
export async function runTool(
  ctx: RequestContext,
  scope: Scope,
  run: () => Promise<unknown>,
): Promise<CallToolResult> {
  try {
    requireScope(ctx, scope);
    return text(await run());
  } catch (error) {
    const { code, message, details } = toAppError(error);
    return {
      ...text({ code, message, ...(details === undefined ? {} : { details }) }),
      isError: true,
    };
  }
}

export function orgIdOf(ctx: RequestContext): string {
  if (!ctx.orgId) throw unauthorized();
  return ctx.orgId;
}
