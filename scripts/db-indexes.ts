import { closeDb } from '../src/shared/db.js';
import { ensureIndexes } from '../src/shared/indexes.js';

try {
  await ensureIndexes();
  console.log('Índices creados.');
} finally {
  await closeDb();
}
