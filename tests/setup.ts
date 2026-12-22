// Valores falsos para tests. Se definen antes de que cualquier test importe `src/config/env.ts`.
const fakeKey = (byte: number) => Buffer.alloc(32, byte).toString('base64');

Object.assign(process.env, {
  NODE_ENV: 'test',
  // Puerto 1: si un test olvida startTestDb(), falla en vez de tocar una base real.
  MONGODB_URI: 'mongodb://127.0.0.1:1',
  MONGODB_DB: 'formmorph_test',
  JWT_SECRET: 'test-only-jwt-secret-not-a-real-secret',
  CRON_SECRET: 'test-only-cron-secret',
  KEK_CURRENT: fakeKey(1),
  KEK_VERSION: '1',
  KEK_PREVIOUS: '',
  BLIND_INDEX_KEY: fakeKey(2),
  CORS_ORIGINS: 'http://localhost:5173',
  APP_URL: 'http://localhost:5173',
  UPSTASH_REDIS_REST_URL: '',
  UPSTASH_REDIS_REST_TOKEN: '',
});
