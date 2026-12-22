import { parseArgs } from 'node:util';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { env } from '../src/config/env.js';
import { seedResponses } from '../src/modules/responses/seed.js';
import { closeDb } from '../src/shared/db.js';

const USAGE = 'Uso: npm run seed:responses -- --orgId <id> --formId <id> [--count 10000]';

const objectId = z.string().regex(/^[0-9a-f]{24}$/i);
const argsSchema = z.object({
  orgId: objectId,
  formId: objectId,
  count: z.coerce.number().int().positive().max(1_000_000).default(10_000),
});

const { values } = parseArgs({
  options: { orgId: { type: 'string' }, formId: { type: 'string' }, count: { type: 'string' } },
});
const args = argsSchema.safeParse(values);

if (!args.success) {
  console.error(USAGE);
  process.exitCode = 1;
} else if (env.NODE_ENV === 'production') {
  console.error('La semilla de datos falsos no se ejecuta en producción.');
  process.exitCode = 1;
} else {
  const { orgId, formId, count } = args.data;
  try {
    const inserted = await seedResponses({ orgId, formId: new ObjectId(formId), count });
    console.log(`Respuestas sembradas: ${inserted}`);
  } finally {
    await closeDb();
  }
}
