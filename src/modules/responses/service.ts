import { ObjectId, type WithId } from 'mongodb';
import type { Role } from '../../shared/context.js';
import { blindIndex, type BlindIndexKind } from '../../shared/crypto/blind-index.js';
import { decryptValue, getOrgDek } from '../../shared/crypto/envelope.js';
import { badRequest, forbidden, notFound } from '../../shared/errors.js';
import { recordAudit } from '../audit/service.js';
import { loadForm } from '../forms/service.js';
import { assertCurrentAccess } from '../members/service.js';
import { getOrg, getOrgsWithRetention } from '../orgs/service.js';
import {
  deleteByBlindIndex,
  deleteResponsesBefore,
  findResponse,
  pageResponses,
  type FormResponse,
} from './repository.js';
import type { EraseInput, ListResponsesQuery } from './schemas.js';

const OBJECT_ID_HEX = /^[0-9a-f]{24}$/i;
const DAY_MS = 24 * 60 * 60 * 1000;

const responseNotFound = () => notFound('Respuesta no encontrada');

/** Lista blanca: `sensitive`, `fingerprintHash` y `orgId` nunca salen de aquí. */
function toView(response: WithId<FormResponse>) {
  const { version, answers, consent, possibleDuplicate, submittedAt } = response;
  return {
    id: response._id.toHexString(),
    formId: response.formId.toHexString(),
    version,
    answers,
    consent,
    possibleDuplicate,
    submittedAt,
  };
}

export async function listResponses(
  orgId: string,
  formId: string,
  { limit, cursor, ...filter }: ListResponsesQuery,
) {
  const form = await loadForm(orgId, formId);
  const page = await pageResponses(orgId, { ...filter, formId: form._id }, { limit, cursor });
  return { items: page.items.map(toView), nextCursor: page.nextCursor };
}

type Sealed = FormResponse['sensitive'];

// `_bi` (blind index) es el único valor que no es un cifrado.
const ciphertexts = (sealed: Sealed) =>
  Object.entries(sealed).filter((entry): entry is [string, string] => typeof entry[1] === 'string');

/** Carga la clave de la org una vez y devuelve cómo descifrar `sensitive`. No audita. */
export async function sensitiveOpener(orgId: string) {
  const org = await getOrg(new ObjectId(orgId));
  if (!org) throw responseNotFound();
  const dek = getOrgDek(org);
  return (sealed: Sealed): Record<string, unknown> =>
    Object.fromEntries(
      ciphertexts(sealed).map(([key, payload]) => [key, decryptValue(dek, payload)]),
    );
}

async function decryptSensitive(orgId: string, sealed: Sealed): Promise<Record<string, unknown>> {
  if (ciphertexts(sealed).length === 0) return {};
  return (await sensitiveOpener(orgId))(sealed);
}

export interface Actor {
  userId: string;
  role: Role;
}

export async function getResponse(orgId: string, actor: Actor, id: string, reveal: boolean) {
  if (reveal) {
    if (actor.role !== 'owner' && actor.role !== 'editor') throw forbidden();
    await assertCurrentAccess(orgId, actor.userId, ['owner', 'editor']);
  }
  const response = OBJECT_ID_HEX.test(id) ? await findResponse(orgId, new ObjectId(id)) : null;
  if (!response) throw responseNotFound();
  if (!reveal) return toView(response);

  const sensitive = await decryptSensitive(orgId, response.sensitive);
  // Antes de responder: si no se puede auditar, los datos no salen.
  await recordAudit(orgId, {
    actorId: actor.userId,
    actorKind: 'org',
    action: 'response.reveal',
    resourceType: 'response',
    resourceId: response._id.toHexString(),
  });
  return { ...toView(response), sensitive };
}

/** Derecho al olvido: borra en todos los formularios de la org lo de ese email o teléfono. */
export async function eraseResponses(
  orgId: string,
  actorId: string,
  input: EraseInput,
): Promise<{ deleted: number }> {
  const indexes: Partial<Record<BlindIndexKind, string>> = {};
  if (input.email !== undefined) indexes.email = blindIndex(orgId, 'email', input.email);
  if (input.phone !== undefined) {
    if (!/\d/.test(input.phone)) throw badRequest('Teléfono inválido');
    indexes.phone = blindIndex(orgId, 'phone', input.phone);
  }
  const deleted = await deleteByBlindIndex(orgId, indexes);
  await recordAudit(orgId, {
    actorId,
    actorKind: 'org',
    action: 'response.erase',
    resourceType: 'org',
    resourceId: orgId,
    count: deleted,
  });
  return { deleted };
}

/** Borra las respuestas más viejas que el plazo de cada org que configuró `retentionDays`. */
export async function purgeExpired(now: Date): Promise<{ deleted: number }> {
  let total = 0;
  for (const { _id, retentionDays } of await getOrgsWithRetention()) {
    const before = new Date(now.getTime() - retentionDays * DAY_MS);
    const deleted = await deleteResponsesBefore(_id, before);
    if (deleted === 0) continue;
    total += deleted;
    await recordAudit(_id, {
      actorId: 'cron',
      actorKind: 'system',
      action: 'response.purge',
      resourceType: 'org',
      resourceId: _id.toHexString(),
      count: deleted,
    });
  }
  return { deleted: total };
}
