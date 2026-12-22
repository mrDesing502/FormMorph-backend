import { z } from 'zod';
import { createSuperadmin } from '../src/modules/platform/service.js';
import { superadminSchema } from '../src/modules/platform/schemas.js';
import { closeDb } from '../src/shared/db.js';

const input = superadminSchema.safeParse({
  email: process.env.SUPERADMIN_EMAIL,
  password: process.env.SUPERADMIN_PASSWORD,
});

if (!input.success) {
  // Solo nombres y motivo: nunca los valores.
  console.error(`SUPERADMIN_EMAIL / SUPERADMIN_PASSWORD inválidas:\n${z.prettifyError(input.error)}`);
  process.exitCode = 1;
} else {
  try {
    const uri = await createSuperadmin(input.data.email, input.data.password);
    console.log(
      uri === null
        ? 'El superadmin ya existe: no se modificó.'
        : `Superadmin creado. Añade este URI a tu app autenticadora (no se volverá a mostrar):\n${uri}`,
    );
  } finally {
    await closeDb();
  }
}
