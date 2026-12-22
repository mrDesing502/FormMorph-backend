import type { OrgId } from '../../shared/repository/tenant-repository.js';
import { insertAuditEntry, type AuditEntry } from './repository.js';

/** Solo identificadores: nunca datos personales ni sensibles. */
export async function recordAudit(
  orgId: OrgId,
  entry: Omit<AuditEntry, 'orgId' | 'at'>,
): Promise<void> {
  await insertAuditEntry(orgId, { ...entry, at: new Date() });
}
