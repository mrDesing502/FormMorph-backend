import type { Document, ObjectId } from 'mongodb';
import type { FieldDef } from '../forms/field-types.js';

export type Granularity = 'day' | 'week';

export interface StatsFilter {
  formId: ObjectId;
  versions: number[];
  from?: Date | undefined;
  to?: Date | undefined;
  /** Salida de `segmentToMatch`. */
  segment?: Document | undefined;
}

export function matchStage({ formId, versions, from, to, segment }: StatsFilter): Document {
  const submittedAt = { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) };
  return {
    $match: {
      formId,
      version: versions.length === 1 ? versions[0] : { $in: versions },
      ...(from || to ? { submittedAt } : {}),
      ...(segment ? { $and: [segment] } : {}),
    },
  };
}

/** `sensitive` nunca entra en el pipeline. */
const PROJECT: Document = { $project: { _id: 0, answers: 1, submittedAt: 1, version: 1 } };

const countBy = (expression: unknown): Document => ({
  $group: { _id: expression, count: { $sum: 1 } },
});

/** Filas ya agregadas de un campo: `{ _id, count }` (y `total` en `number`). */
function fieldStages(field: FieldDef): Document[] {
  const path = `answers.${field.fieldKey}`;
  const value = `$${path}`;
  const answered = { $match: { [path]: { $exists: true, $nin: [null, '', []] } } };
  switch (field.type) {
    case 'single_choice':
    case 'yes_no':
    case 'scale':
    case 'nps':
      return [answered, countBy(value)];
    case 'multi_choice':
      return [answered, { $unwind: value }, countBy(value)];
    case 'number':
      // Valores libres: en rangos, para que la salida esté acotada.
      return [
        answered,
        {
          $bucketAuto: {
            groupBy: value,
            buckets: 10,
            output: { count: { $sum: 1 }, total: { $sum: value } },
          },
        },
      ];
    default:
      return [answered, { $count: 'count' }];
  }
}

/** Los nombres de faceta son posicionales: `f0`, `f1`… siguen el orden de `fields`. */
export function statsPipeline(
  filter: StatsFilter,
  fields: FieldDef[],
  granularity: Granularity,
): Document[] {
  const bucket = {
    $dateTrunc: { date: '$submittedAt', unit: granularity, startOfWeek: 'monday' },
  };
  return [
    matchStage(filter),
    PROJECT,
    {
      $facet: {
        total: [{ $count: 'count' }],
        trend: [countBy(bucket), { $sort: { _id: 1 } }],
        ...Object.fromEntries(fields.map((field, i) => [`f${i}`, fieldStages(field)])),
      },
    },
  ];
}

/** Un campo en varias versiones: facetas `t<v>` (total) y `f<v>` (filas). */
export function comparePipeline(
  filter: StatsFilter,
  fieldByVersion: ReadonlyMap<number, FieldDef | undefined>,
): Document[] {
  const facets = filter.versions.flatMap((version): [string, Document[]][] => {
    const only = { $match: { version } };
    const field = fieldByVersion.get(version);
    return [
      [`t${version}`, [only, { $count: 'count' }]],
      ...(field ? [[`f${version}`, [only, ...fieldStages(field)]] as [string, Document[]]] : []),
    ];
  });
  return [matchStage(filter), PROJECT, { $facet: Object.fromEntries(facets) }];
}
