import type { Document, Filter, ObjectId } from 'mongodb';
import { TenantRepository, type OrgId } from '../../shared/repository/tenant-repository.js';
import type { FormResponse } from '../responses/repository.js';

const BATCH_SIZE = 500;

const responses = new TenantRepository<FormResponse>('responses');

export interface ContactFilter {
  formId: ObjectId;
  version: number;
  /** Corte: lo que llegue durante la descarga no entra. */
  until: Date;
  /** Salida de `segmentToMatch`. */
  segment?: Document | undefined;
}

/** Solo quien aceptó marketing: la condición va en la consulta, nunca se filtra después. */
const contactsQuery = ({ formId, version, until, segment }: ContactFilter) =>
  ({
    formId,
    version,
    'consent.marketing': true,
    submittedAt: { $lte: until },
    ...(segment ? { $and: [segment] } : {}),
  }) as Filter<FormResponse>;

export const countContacts = (orgId: OrgId, filter: ContactFilter): Promise<number> =>
  responses.count(orgId, contactsQuery(filter));

export const openContacts = (orgId: OrgId, filter: ContactFilter, limit: number) =>
  responses.cursor(orgId, contactsQuery(filter), {
    projection: { answers: 1, sensitive: 1, submittedAt: 1 },
    sort: { submittedAt: 1 },
    batchSize: BATCH_SIZE,
    limit,
  });
