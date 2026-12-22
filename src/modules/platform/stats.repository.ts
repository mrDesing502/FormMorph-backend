import type { Document, ObjectId } from 'mongodb';
import { getDb } from '../../shared/db.js';
import type { OrgStatus } from '../orgs/repository.js';

// Vista de plataforma: lee todas las orgs a propósito. Solo conteos, fechas y nombre de la org;
// nunca el contenido de una respuesta.

export interface InactiveOrgRow {
  _id: ObjectId;
  orgName: string;
  lastResponseAt: Date | null;
}

export interface NearLimitRow {
  _id: ObjectId;
  orgName: string;
  used: number;
  limit: number;
}

async function aggregate<T extends Document>(name: string, pipeline: Document[]): Promise<T[]> {
  return (await getDb()).collection(name).aggregate<T>(pipeline).toArray();
}

export const countOrgsByStatus = () =>
  aggregate<{ _id: OrgStatus; count: number }>('orgs', [
    { $group: { _id: '$status', count: { $sum: 1 } } },
  ]);

/** `_id` es el día UTC `YYYY-MM-DD`; los días sin respuestas no aparecen. */
export const countResponsesByDay = (since: Date) =>
  aggregate<{ _id: string; count: number }>('responses', [
    { $match: { submittedAt: { $gte: since } } },
    {
      $group: {
        _id: { $dateToString: { format: '%Y-%m-%d', date: '$submittedAt' } },
        count: { $sum: 1 },
      },
    },
  ]);

/** Orgs activas cuya última respuesta es anterior a `since`, o que no tienen ninguna. */
export const findInactiveOrgs = (since: Date) =>
  aggregate<InactiveOrgRow>('orgs', [
    { $match: { status: 'active' } },
    {
      $lookup: {
        from: 'responses',
        localField: '_id',
        foreignField: 'orgId',
        pipeline: [
          { $sort: { submittedAt: -1 } },
          { $limit: 1 },
          { $project: { _id: 0, submittedAt: 1 } },
        ],
        as: 'last',
      },
    },
    {
      $project: {
        orgName: 1,
        lastResponseAt: { $ifNull: [{ $first: '$last.submittedAt' }, null] },
      },
    },
    { $match: { $or: [{ lastResponseAt: null }, { lastResponseAt: { $lt: since } }] } },
    { $sort: { lastResponseAt: 1, _id: 1 } },
  ]);

/** Orgs con respuestas desde `since` en al menos `ratio` de su límite (límite 0: se omiten). */
export const findOrgsNearLimit = (since: Date, ratio: number) =>
  aggregate<NearLimitRow>('responses', [
    { $match: { submittedAt: { $gte: since } } },
    { $group: { _id: '$orgId', used: { $sum: 1 } } },
    {
      $lookup: {
        from: 'orgs',
        localField: '_id',
        foreignField: '_id',
        pipeline: [{ $project: { _id: 0, orgName: 1, limits: 1 } }],
        as: 'org',
      },
    },
    { $unwind: '$org' },
    { $project: { used: 1, orgName: '$org.orgName', limit: '$org.limits.maxResponsesPerMonth' } },
    {
      $match: {
        limit: { $gt: 0 },
        $expr: { $gte: ['$used', { $multiply: ['$limit', ratio] }] },
      },
    },
    { $sort: { _id: 1 } },
  ]);
