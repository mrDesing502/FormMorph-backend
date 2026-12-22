import type { ObjectId } from 'mongodb';
import { TenantRepository, type OrgId } from '../../shared/repository/tenant-repository.js';
import type { TokenKind } from '../../shared/context.js';

export interface AuditEntry {
  orgId: ObjectId;
  actorId: string;
  actorKind: TokenKind;
  action: string;
  resourceType: string;
  resourceId: string;
  at: Date;
}

const auditLog = new TenantRepository<AuditEntry>('audit_log');

export async function insertAuditEntry(
  orgId: OrgId,
  entry: Omit<AuditEntry, 'orgId'>,
): Promise<void> {
  await auditLog.insertOne(orgId, entry);
}
