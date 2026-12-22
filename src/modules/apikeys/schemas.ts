import { z } from 'zod';

export const ORG_SCOPES = ['forms:read', 'forms:write', 'stats:read', 'responses:read'] as const;
export const PLATFORM_SCOPES = ['platform:admin'] as const;

export type Scope = (typeof ORG_SCOPES)[number] | (typeof PLATFORM_SCOPES)[number];

// Qué scopes admite cada tipo de key se comprueba en el service.
export const createApiKeySchema = z.strictObject({
  name: z.string().trim().min(1).max(80),
  scopes: z.array(z.string()).min(1).max(10),
});

export const listApiKeysSchema = z.object({
  limit: z.coerce.number().int().positive().default(20),
  cursor: z
    .string()
    .regex(/^[0-9a-f]{24}$/i, 'cursor inválido')
    .optional(),
});

export type CreateApiKeyBody = z.infer<typeof createApiKeySchema>;
export type ListApiKeysQuery = z.infer<typeof listApiKeysSchema>;
