import { backfillBlindIndexes } from '../src/modules/responses/backfill.js';
import { closeDb } from '../src/shared/db.js';

try {
  const { scanned, updated } = await backfillBlindIndexes();
  console.log(`Respuestas revisadas: ${scanned}. Actualizadas: ${updated}.`);
} finally {
  await closeDb();
}
