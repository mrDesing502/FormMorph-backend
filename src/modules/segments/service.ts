import { ObjectId, type WithId } from 'mongodb';
import { getFormStats, loadVersion, segmentFilter } from '../analytics/service.js';
import type { Condition } from '../forms/field-types.js';
import { loadForm } from '../forms/service.js';
import { insertSegment, pageSegments, type Segment } from './repository.js';
import type { ListSegmentsQuery } from './schemas.js';

const toView = (saved: WithId<Segment>) => ({
  id: saved._id.toHexString(),
  formId: saved.formId.toHexString(),
  name: saved.name,
  segment: saved.segment,
  createdAt: saved.createdAt,
});

/** Se valida contra los campos de la versión actual del formulario. */
export async function createSegment(
  orgId: string,
  userId: string,
  { name, formId, segment }: { name: string; formId: string; segment: Condition },
) {
  const form = await loadForm(orgId, formId);
  const { fields } = await loadVersion(orgId, form._id, form.currentVersion);
  segmentFilter(segment, fields);
  const saved = await insertSegment(orgId, {
    formId: form._id,
    name,
    segment,
    createdBy: new ObjectId(userId),
    createdAt: new Date(),
  });
  return toView(saved);
}

export async function listSegments(orgId: string, { formId, limit, cursor }: ListSegmentsQuery) {
  const form = formId === undefined ? undefined : await loadForm(orgId, formId);
  const page = await pageSegments(orgId, form?._id, { limit, cursor });
  return { items: page.items.map(toView), nextCursor: page.nextCursor };
}

/** Mismas reglas de anónimo que las estadísticas: con menos de 5, `count` es 0 y `suppressed`. */
export async function previewSegment(
  orgId: string,
  formId: string,
  segment: Condition,
  version: number | undefined,
) {
  const stats = await getFormStats(orgId, formId, { segment, version, granularity: 'day' });
  return { count: stats.total, stats };
}
