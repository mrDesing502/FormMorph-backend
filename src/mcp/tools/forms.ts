import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { publish } from '../../modules/forms/publish.service.js';
import { createFormSchema, draftSchema, listFormsSchema } from '../../modules/forms/schemas.js';
import { createForm, listForms } from '../../modules/forms/service.js';
import type { RequestContext } from '../../shared/context.js';
import { orgIdOf, runTool } from './result.js';

const looseObject = z.record(z.string(), z.unknown());

// `fields` y `settings` se validan con `draftSchema` al ejecutar: publicar su JSON Schema
// (condiciones anidadas) haría enorme la respuesta de `tools/list`.
const createInput = createFormSchema.extend({
  fields: z
    .array(looseObject)
    .max(100)
    .optional()
    .describe(
      'Campos del borrador: { fieldKey, type, label, required?, sensitive?, options?, min?, max?, ' +
        'visibleIf?, requiredIf? }. type: short_text, long_text, email, phone, number, ' +
        'single_choice, multi_choice, scale, nps, date, yes_no.',
    ),
  settings: looseObject.optional().describe('{ consentText? }'),
});

export function registerFormTools(server: McpServer, ctx: RequestContext): void {
  server.registerTool(
    'list_forms',
    { description: 'Lista los formularios de la organización', inputSchema: listFormsSchema },
    (query) => runTool(ctx, 'forms:read', () => listForms(orgIdOf(ctx), query)),
  );

  server.registerTool(
    'create_form',
    {
      description: 'Crea un formulario en borrador, opcionalmente con sus campos',
      inputSchema: createInput,
    },
    ({ fields, settings, ...input }) =>
      runTool(ctx, 'forms:write', () =>
        createForm(orgIdOf(ctx), input, draftSchema.parse({ fields: fields ?? [], settings })),
      ),
  );

  server.registerTool(
    'publish_version',
    {
      description: 'Publica el borrador de un formulario como versión nueva',
      inputSchema: z.object({ formId: z.string() }),
    },
    ({ formId }) =>
      runTool(ctx, 'forms:write', () => publish(orgIdOf(ctx), formId, ctx.userId)),
  );
}
