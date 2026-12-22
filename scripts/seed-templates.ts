import { upsertTemplateByTitle } from '../src/modules/templates/service.js';
import { closeDb } from '../src/shared/db.js';
import { SEED_TEMPLATES } from './templates-data.js';

try {
  for (const template of SEED_TEMPLATES) await upsertTemplateByTitle(template);
  console.log(`Plantillas creadas o actualizadas: ${SEED_TEMPLATES.length}`);
} finally {
  await closeDb();
}
