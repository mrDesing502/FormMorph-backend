import { notFound } from '../../shared/errors.js';
import { conditionFieldKeys, type Condition, type FieldDef } from '../forms/field-types.js';
import { findVersion } from '../forms/repository.js';
import { loadForm } from '../forms/service.js';
import { incompatibleTarget } from '../responses/conditions.js';
import { comparePipeline, statsPipeline, type Granularity } from './pipelines.js';
import { runFacets, type FacetRow } from './repository.js';
import { invalidSegment, segmentToMatch } from './segment-to-match.js';

/** En formularios anónimos no se publica ningún grupo más pequeño. */
const MIN_GROUP = 5;

export type FieldStat =
  | { counts: Record<string, number> }
  | { avg: number | null; distribution: { min: number; max: number; count: number }[] }
  | { nps: number | null; promoters: number; passives: number; detractors: number }
  | { answeredRate: number };

export interface FormStats {
  total: number;
  trend: { bucket: string; count: number }[];
  fields: Record<string, FieldStat>;
  /** Anónimo con menos de 5 respuestas en el filtro: no se publica ni el total. */
  suppressed?: true;
}

export interface VersionComparison {
  fieldKey: string;
  versions: { version: number; total: number; stat: FieldStat | null; suppressed?: true }[];
}

export interface StatsOptions {
  version?: number | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
  granularity: Granularity;
  segment?: Condition | undefined;
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

/** `undefined`: el grupo es demasiado pequeño para publicarlo. */
function fieldStat(
  field: FieldDef,
  rows: FacetRow[],
  total: number,
  anonymous: boolean,
): FieldStat | undefined {
  const visible = (count: number) => !anonymous || count >= MIN_GROUP;
  const small = (count: number) => anonymous && count > 0 && count < MIN_GROUP;
  const answered = sum(rows.map((row) => row.count));

  switch (field.type) {
    case 'single_choice':
    case 'multi_choice':
    case 'yes_no': {
      const options = field.type === 'yes_no' ? [true, false] : field.options;
      const found = new Map(rows.map((row) => [row._id, row.count]));
      const entries = options
        .map((option) => [String(option), found.get(option) ?? 0] as const)
        .filter(([, count]) => visible(count));
      return { counts: Object.fromEntries(entries) };
    }
    case 'scale':
    case 'number': {
      if (small(answered)) return undefined;
      const isNumber = field.type === 'number';
      const buckets = rows.map((row) => {
        const { min, max } = isNumber
          ? (row._id as { min: number; max: number })
          : { min: row._id as number, max: row._id as number };
        return { min, max, count: row.count };
      });
      const total = sum(
        rows.map((row) => (isNumber ? (row.total ?? 0) : (row._id as number) * row.count)),
      );
      return {
        avg: answered === 0 ? null : total / answered,
        distribution: buckets.filter((b) => visible(b.count)).sort((a, b) => a.min - b.min),
      };
    }
    case 'nps': {
      const between = (low: number, high: number) =>
        sum(
          rows
            .filter((row) => (row._id as number) >= low && (row._id as number) <= high)
            .map((row) => row.count),
        );
      const promoters = between(9, 10);
      const passives = between(7, 8);
      const detractors = between(0, 6);
      // Los tres grupos y el índice se deducen entre sí: o salen todos o ninguno.
      if ([promoters, passives, detractors].some(small)) return undefined;
      const nps = answered === 0 ? null : ((promoters - detractors) / answered) * 100;
      return { nps, promoters, passives, detractors };
    }
    default:
      if (small(answered)) return undefined;
      return { answeredRate: total === 0 ? 0 : answered / total };
  }
}

export async function loadVersion(orgId: string, formId: Parameters<typeof findVersion>[1], v: number) {
  const version = v > 0 ? await findVersion(orgId, formId, v) : null;
  if (!version) throw notFound('Versión no encontrada', 'VERSION_NOT_FOUND');
  return version;
}

/** El segmento solo puede mirar campos no sensibles de la versión, con valores de su tipo. */
export function segmentFilter(segment: Condition, fields: FieldDef[]) {
  const usable = new Map(fields.filter((f) => !f.sensitive).map((f) => [f.fieldKey, f]));
  const match = segmentToMatch(segment);
  const target =
    conditionFieldKeys(segment).find((key) => !usable.has(key)) ??
    incompatibleTarget(segment, usable);
  if (target !== undefined) throw invalidSegment({ target });
  return match;
}

/** Sin `version` se usa la actual, para campos y respuestas: nunca se mezclan versiones. */
export async function getFormStats(
  orgId: string,
  formId: string,
  { version, from, to, granularity, segment }: StatsOptions,
): Promise<FormStats> {
  const form = await loadForm(orgId, formId);
  const found = await loadVersion(orgId, form._id, version ?? form.currentVersion);
  const fields = found.fields.filter((field) => !field.sensitive);
  const filter = {
    formId: form._id,
    versions: [found.version],
    from,
    to,
    segment: segment && segmentFilter(segment, found.fields),
  };
  const facets = await runFacets(orgId, statsPipeline(filter, fields, granularity));

  const total = facets.total?.[0]?.count ?? 0;
  if (form.anonymous && total < MIN_GROUP) {
    return { total: 0, trend: [], fields: {}, suppressed: true };
  }
  const trend = (facets.trend ?? [])
    .filter((row) => !form.anonymous || row.count >= MIN_GROUP)
    .map((row) => ({ bucket: (row._id as Date).toISOString().slice(0, 10), count: row.count }));
  const stats = fields.flatMap((field, i) => {
    const stat = fieldStat(field, facets[`f${i}`] ?? [], total, form.anonymous);
    return stat ? [[field.fieldKey, stat] as const] : [];
  });
  return { total, trend, fields: Object.fromEntries(stats) };
}

export async function compareVersions(
  orgId: string,
  formId: string,
  fieldKey: string,
  versions: number[],
): Promise<VersionComparison> {
  const form = await loadForm(orgId, formId);
  const fieldByVersion = new Map<number, FieldDef | undefined>();
  for (const number of versions) {
    const { fields } = await loadVersion(orgId, form._id, number);
    fieldByVersion.set(
      number,
      fields.find((field) => field.fieldKey === fieldKey && !field.sensitive),
    );
  }
  if (![...fieldByVersion.values()].some(Boolean)) {
    throw notFound('Campo no encontrado', 'FIELD_NOT_FOUND');
  }
  const pipeline = comparePipeline({ formId: form._id, versions }, fieldByVersion);
  const facets = await runFacets(orgId, pipeline);

  return {
    fieldKey,
    versions: versions.map((version) => {
      const total = facets[`t${version}`]?.[0]?.count ?? 0;
      if (form.anonymous && total < MIN_GROUP) {
        return { version, total: 0, stat: null, suppressed: true as const };
      }
      const field = fieldByVersion.get(version);
      const stat = field && fieldStat(field, facets[`f${version}`] ?? [], total, form.anonymous);
      return { version, total, stat: stat ?? null };
    }),
  };
}
