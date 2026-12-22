import { AppError } from '../../shared/errors.js';
import { existsPendingByEmail, insertOrg, type OrgLimits, type OrgStatus } from './repository.js';
import type { OrgRequestInput } from './schemas.js';

const DEFAULT_LIMITS: OrgLimits = { maxForms: 20, maxResponsesPerMonth: 5000 };

export async function requestOrg(input: OrgRequestInput): Promise<{ id: string; status: OrgStatus }> {
  // Sin índice único todavía (Tarea 5.1): dos envíos simultáneos podrían pasar ambos.
  if (await existsPendingByEmail(input.contactEmail)) {
    throw new AppError(409, 'ORG_REQUEST_PENDING', 'Ya hay una solicitud pendiente con ese email');
  }

  const status: OrgStatus = 'pending';
  const id = await insertOrg({
    ...input,
    status,
    limits: { ...DEFAULT_LIMITS },
    createdAt: new Date(),
  });
  return { id, status };
}
