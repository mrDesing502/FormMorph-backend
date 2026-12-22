import type { ObjectId } from 'mongodb';
import { getDb } from '../../shared/db.js';
import { TenantRepository, type OrgId } from '../../shared/repository/tenant-repository.js';
import type { TokenKind } from '../../shared/context.js';

export interface AuditEntry {
  orgId: ObjectId;
  actorId: string;
  /** `system`: tareas programadas. */
  actorKind: TokenKind | 'system';
  action: string;
  resourceType: string;
  resourceId: string;
  /** Documentos afectados en operaciones masivas. */
  count?: number;
  /** Filtro de una exportación, sin valores libres (podrían ser datos personales). */
  segment?: object;
  at: Date;
}

const auditLog = new TenantRepository<AuditEntry>('audit_log');

export async function insertAuditEntry(
  orgId: OrgId,
  entry: Omit<AuditEntry, 'orgId'>,
): Promise<void> {
  await auditLog.insertOne(orgId, entry);
}

/** Acciones de plataforma que no recaen sobre ninguna organización: van sin `orgId`. */
export async function insertPlatformAuditEntry(entry: Omit<AuditEntry, 'orgId'>): Promise<void> {
  await (await getDb()).collection('audit_log').insertOne({ ...entry });
}
