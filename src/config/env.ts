import { z } from 'zod';

const emptyToUndefined = (value: unknown): unknown => (value === '' ? undefined : value);

const key32 = z
  .base64()
  .refine((value) => Buffer.from(value, 'base64').length === 32, 'Debe ser de 32 bytes en base64');

const DEV_APP_URL = 'http://localhost:5173';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  MONGODB_URI: z.string().regex(/^mongodb(\+srv)?:\/\//, 'Debe empezar con mongodb:// o mongodb+srv://'),
  MONGODB_DB: z.string().min(1),
  JWT_SECRET: z.string().min(32),
  CRON_SECRET: z.string().min(16),
  KEK_CURRENT: key32,
  KEK_VERSION: z.coerce.number().int().positive(),
  KEK_PREVIOUS: z.preprocess(emptyToUndefined, key32.optional()),
  BLIND_INDEX_KEY: key32,
  CORS_ORIGINS: z.string().transform((value) =>
    value
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
  ),
  // URL del frontend: base de los links de invitación.
  APP_URL: z.preprocess(emptyToUndefined, z.url({ protocol: /^https?$/ }).optional()),
  // Segundo factor del superadmin. `off` solo para demos: basta la contraseña.
  PLATFORM_TOTP: z.preprocess(emptyToUndefined, z.enum(['on', 'off']).default('on')),
  UPSTASH_REDIS_REST_URL: z.preprocess(emptyToUndefined, z.url().optional()),
  UPSTASH_REDIS_REST_TOKEN: z.preprocess(emptyToUndefined, z.string().optional()),
})
  .refine((value) => value.NODE_ENV !== 'production' || value.APP_URL !== undefined, {
    path: ['APP_URL'],
    message: 'Obligatoria en producción',
  })
  // En serverless el rate limit en memoria no se comparte entre instancias.
  .refine((value) => value.NODE_ENV !== 'production' || value.UPSTASH_REDIS_REST_URL !== undefined, {
    path: ['UPSTASH_REDIS_REST_URL'],
    message: 'Obligatoria en producción',
  })
  .refine((value) => value.NODE_ENV !== 'production' || value.UPSTASH_REDIS_REST_TOKEN !== undefined, {
    path: ['UPSTASH_REDIS_REST_TOKEN'],
    message: 'Obligatoria en producción',
  })
  .transform((value) => ({ ...value, APP_URL: (value.APP_URL ?? DEV_APP_URL).replace(/\/+$/, '') }));

export type Env = z.infer<typeof envSchema>;

function loadEnv(source: NodeJS.ProcessEnv): Env {
  // La integración Upstash del Marketplace de Vercel inyecta KV_REST_API_URL/TOKEN.
  const result = envSchema.safeParse({
    ...source,
    UPSTASH_REDIS_REST_URL: source.UPSTASH_REDIS_REST_URL || source.KV_REST_API_URL,
    UPSTASH_REDIS_REST_TOKEN: source.UPSTASH_REDIS_REST_TOKEN || source.KV_REST_API_TOKEN,
  });
  if (!result.success) {
    // Solo nombres y motivo: nunca los valores.
    throw new Error(`Variables de entorno inválidas:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

export const env: Env = loadEnv(process.env);
