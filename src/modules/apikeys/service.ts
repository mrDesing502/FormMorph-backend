import { createHash, randomBytes } from 'node:crypto';
import { ObjectId, type WithId } from 'mongodb';
import type { TokenKind } from '../../shared/context.js';
import { AppError, badRequest, notFound, unauthorized } from '../../shared/errors.js';
import { recordAudit, recordPlatformAudit } from '../audit/service.js';
import { assertStillOwner } from '../members/service.js';
import { getOrg } from '../orgs/service.js';
import {
  findKeyByHash,
  insertPlatformKey,
  listPlatformKeys,
  platformKeyExists,
  revokePlatformKey,
  touchKey,
} from './global.repository.js';
import {
  countActiveOrgKeys,
  deleteOrgKey,
  insertOrgKey,
  orgKeyExists,
  pageOrgKeys,
  revokeOrgKey,
  type ApiKey,
} from './repository.js';
import { ORG_SCOPES, PLATFORM_SCOPES, type ListApiKeysQuery, type Scope } from './schemas.js';

const MAX_ACTIVE_ORG_KEYS = 20;
const MAX_PAGE = 100;
const PREFIX_LENGTH = 11;
const KEY_FORMAT = /^fm_[A-Za-z0-9_-]{43}$/;
const OBJECT_ID_HEX = /^[0-9a-f]{24}$/i;

export type KeyOwner = { kind: 'org'; orgId: string } | { kind: 'platform' };

export type CreateApiKeyInput = {
  name: string;
  scopes: string[];
  createdBy: string;
} & ({ kind: 'org'; orgId: string } | { kind: 'platform'; orgId?: undefined });

export interface ApiKeyContext {
  kind: TokenKind;
  orgId?: string;
  scopes: string[];
  apiKeyId: string;
  /** Quien creó la key. */
  userId: string;
}

const hashKey = (key: string) => createHash('sha256').update(key).digest('hex');

const keyNotFound = () => notFound('API key no encontrada');

const limitReached = () =>
  new AppError(403, 'LIMIT_REACHED', `Máximo ${MAX_ACTIVE_ORG_KEYS} API keys activas`);

function assertScopes(kind: TokenKind, scopes: string[]): asserts scopes is Scope[] {
  const allowed: readonly string[] = kind === 'org' ? ORG_SCOPES : PLATFORM_SCOPES;
  const valid =
    scopes.length > 0 &&
    new Set(scopes).size === scopes.length &&
    scopes.every((scope) => allowed.includes(scope));
  if (!valid) throw badRequest('Scopes inválidos', { allowed }, 'VALIDATION_ERROR');
}

// Sin la key ni el hash: solo ids y acción.
async function audit(owner: KeyOwner, actorId: string, action: string, id: ObjectId) {
  const entry = {
    actorId,
    actorKind: owner.kind,
    action,
    resourceType: 'api_key',
    resourceId: id.toHexString(),
  };
  if (owner.kind === 'org') await recordAudit(owner.orgId, entry);
  else await recordPlatformAudit(entry);
}

/** La key en claro solo existe en la respuesta de esta función. */
export async function createApiKey(input: CreateApiKeyInput) {
  const { name, scopes, createdBy } = input;
  assertScopes(input.kind, scopes);
  if (input.kind === 'org') {
    // Un owner ya eliminado, con el JWT vigente, no debe poder dejarse una key permanente.
    await assertStillOwner(input.orgId, createdBy);
    if ((await countActiveOrgKeys(input.orgId)) >= MAX_ACTIVE_ORG_KEYS) throw limitReached();
  }

  const key = `fm_${randomBytes(32).toString('base64url')}`;
  const document = {
    kind: input.kind,
    name,
    scopes,
    hash: hashKey(key),
    prefix: key.slice(0, PREFIX_LENGTH),
    createdBy: new ObjectId(createdBy),
    createdAt: new Date(),
    lastUsedAt: null,
    revokedAt: null,
  };

  let saved: WithId<ApiKey>;
  if (input.kind === 'org') {
    saved = await insertOrgKey(input.orgId, document);
    // Dos altas simultáneas pasan el chequeo previo: la que excede se deshace.
    if ((await countActiveOrgKeys(input.orgId)) > MAX_ACTIVE_ORG_KEYS) {
      await deleteOrgKey(input.orgId, saved._id);
      throw limitReached();
    }
  } else {
    saved = await insertPlatformKey(document);
  }

  await audit(input, createdBy, 'apikeys.create', saved._id);
  return {
    id: saved._id.toHexString(),
    key,
    prefix: saved.prefix,
    name,
    scopes: saved.scopes,
    createdAt: saved.createdAt,
  };
}

// Lista explícita de campos: el hash nunca sale.
function toView(key: WithId<ApiKey>) {
  const { name, prefix, scopes, createdAt, lastUsedAt, revokedAt } = key;
  return {
    id: key._id.toHexString(),
    name,
    prefix,
    scopes,
    createdBy: key.createdBy.toHexString(),
    createdAt,
    lastUsedAt,
    revokedAt,
  };
}

export async function listApiKeys(owner: KeyOwner, { limit, cursor }: ListApiKeysQuery) {
  if (owner.kind === 'org') {
    const page = await pageOrgKeys(owner.orgId, { limit, cursor });
    return { items: page.items.map(toView), nextCursor: page.nextCursor };
  }
  const size = Math.min(limit, MAX_PAGE);
  // Se pide uno de más para saber si hay otra página.
  const found = await listPlatformKeys(cursor, size + 1);
  const items = found.slice(0, size).map(toView);
  return { items, nextCursor: found.length > size ? (items.at(-1)?.id ?? null) : null };
}

/** Idempotente: revocar una key ya revocada no hace nada. */
export async function revokeApiKey(owner: KeyOwner, actorId: string, id: string): Promise<void> {
  if (owner.kind === 'org') await assertStillOwner(owner.orgId, actorId);
  if (!OBJECT_ID_HEX.test(id)) throw keyNotFound();
  const keyId = new ObjectId(id);
  const now = new Date();

  const revoked =
    owner.kind === 'org'
      ? await revokeOrgKey(owner.orgId, keyId, now)
      : await revokePlatformKey(keyId, now);
  if (revoked) {
    await audit(owner, actorId, 'apikeys.revoke', keyId);
    return;
  }

  const exists =
    owner.kind === 'org'
      ? await orgKeyExists(owner.orgId, keyId)
      : await platformKeyExists(keyId);
  if (!exists) throw keyNotFound();
}

/** Todo fallo es el mismo 401, para no revelar si la key existe o por qué no vale. */
export async function resolveApiKey(key: string): Promise<ApiKeyContext> {
  const invalid = () => unauthorized('API key inválida');
  if (!KEY_FORMAT.test(key)) throw invalid();

  const found = await findKeyByHash(hashKey(key));
  if (!found || found.revokedAt !== null) throw invalid();
  const { kind, orgId, scopes } = found;
  if (kind === 'org' && (!orgId || (await getOrg(orgId))?.status !== 'active')) throw invalid();

  await touchKey(found._id, new Date());
  return {
    kind,
    ...(kind === 'org' && orgId ? { orgId: orgId.toHexString() } : {}),
    scopes,
    apiKeyId: found._id.toHexString(),
    userId: found.createdBy.toHexString(),
  };
}
