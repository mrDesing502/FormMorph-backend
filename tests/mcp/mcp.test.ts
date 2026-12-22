import { ObjectId } from 'mongodb';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { createApiKey, revokeApiKey } from '../../src/modules/apikeys/service.js';
import { ORG_SCOPES, PLATFORM_SCOPES } from '../../src/modules/apikeys/schemas.js';
import { ensureIndexes } from '../../src/shared/indexes.js';
import { clearDb, startTestDb, stopTestDb } from '../helpers/db.js';
import { setupOrg } from '../helpers/forms.js';
import { col, insertOrg } from '../helpers/members.js';

beforeAll(async () => {
  await startTestDb();
  await ensureIndexes();
});
afterAll(stopTestDb);
beforeEach(clearDb);

interface ToolResult {
  content: { type: string; text: string }[];
  isError?: boolean;
}
interface RpcBody {
  result: ToolResult & { tools: { name: string }[] };
  error?: { code: string };
}

const post = (key: string | undefined, method: string, params: object = {}) => {
  const req = request(createApp()).post('/mcp').set('Accept', 'application/json, text/event-stream');
  if (key) void req.set('Authorization', `Bearer ${key}`);
  return req.send({ jsonrpc: '2.0', id: 1, method, params });
};

async function toolNames(key: string) {
  const res = await post(key, 'tools/list').expect(200);
  return (res.body as RpcBody).result.tools.map((tool) => tool.name).sort();
}

async function call(key: string, name: string, args: object = {}) {
  const res = await post(key, 'tools/call', { name, arguments: args }).expect(200);
  const { content, isError = false } = (res.body as RpcBody).result;
  const raw = content[0]?.text ?? '';
  let data: unknown = raw;
  try {
    data = JSON.parse(raw);
  } catch {
    // Errores del propio SDK: texto plano.
  }
  return { isError, data, raw };
}

async function setup(scopes: string[] = [...ORG_SCOPES]) {
  const org = await setupOrg();
  const { key, id } = await createApiKey({
    kind: 'org',
    orgId: org.orgId,
    name: 'mcp',
    scopes,
    createdBy: org.owner.userId,
  });
  return { ...org, key, keyId: id };
}

async function platformKey() {
  const userId = new ObjectId().toHexString();
  const { key } = await createApiKey({
    kind: 'platform',
    name: 'ops',
    scopes: [...PLATFORM_SCOPES],
    createdBy: userId,
  });
  return { key, userId };
}

const answers = {
  name: 'Ana',
  plan: 'pro',
  age: 30,
  email: 'secreta@example.com',
  phone: '+52 55 1234 5678',
};

const ORG_TOOLS = ['create_form', 'get_stats', 'list_forms', 'list_responses', 'publish_version'];
const PLATFORM_TOOLS = ['approve_org', 'list_pending_orgs', 'platform_stats', 'suspend_org'];

describe('/mcp: autenticación y lista de tools', () => {
  it('sin key, con key inválida, con JWT o revocada → 401', async () => {
    const { key, keyId, orgId, owner } = await setup();
    const jwt = owner.headers.Authorization.replace('Bearer ', '');
    for (const bad of [undefined, `fm_${'a'.repeat(43)}`, jwt]) {
      await post(bad, 'tools/list').expect(401);
    }
    await post(key, 'tools/list').expect(200);

    await revokeApiKey({ kind: 'org', orgId }, owner.userId, keyId);

    await post(key, 'tools/list').expect(401);
  });

  it('GET y DELETE → 405 (sin sesiones)', async () => {
    const { key } = await setup();
    const app = createApp();
    for (const method of ['get', 'delete'] as const) {
      await request(app)[method]('/mcp').set('Authorization', `Bearer ${key}`).expect(405);
    }
  });

  it('tools/list depende del tipo de key, no de sus scopes', async () => {
    const { key } = await setup(['forms:read']);
    const platform = await platformKey();

    expect(await toolNames(key)).toEqual(ORG_TOOLS);
    expect(await toolNames(platform.key)).toEqual(PLATFORM_TOOLS);
  });

  it('una key no puede llamar tools del otro tipo', async () => {
    const { key } = await setup();
    const platform = await platformKey();

    expect((await call(key, 'platform_stats')).isError).toBe(true);
    expect((await call(platform.key, 'list_forms')).isError).toBe(true);
  });
});

describe('/mcp: tools de organización', () => {
  it('sin el scope → isError FORBIDDEN_SCOPE y no hace nada', async () => {
    const { key } = await setup(['forms:read']);

    for (const [name, args] of [
      ['create_form', { title: 'x' }],
      ['publish_version', { formId: 'x' }],
      ['get_stats', { formId: 'x' }],
      ['list_responses', { formId: 'x' }],
    ] as const) {
      const res = await call(key, name, args);
      expect(res).toMatchObject({ isError: true, data: { code: 'FORBIDDEN_SCOPE' } });
    }
    expect(await (await col('forms')).countDocuments()).toBe(0);
  });

  it('create_form con campos, publish_version y list_forms', async () => {
    const { key, owner } = await setup();

    const created = await call(key, 'create_form', {
      title: 'Desde MCP',
      fields: [{ fieldKey: 'nps', type: 'nps', label: 'NPS' }],
    });
    const { id } = created.data as { id: string };
    const published = await call(key, 'publish_version', { formId: id });
    const list = await call(key, 'list_forms');

    expect(published.data).toEqual({ version: 1 });
    expect(list.data).toMatchObject({ items: [{ id, status: 'published', currentVersion: 1 }] });
    const version = await (await col('form_versions')).findOne({});
    expect(String(version?.publishedBy)).toBe(owner.userId);
  });

  it('un campo inválido → VALIDATION_ERROR sin crear el formulario', async () => {
    const { key } = await setup();

    const res = await call(key, 'create_form', { title: 'x', fields: [{ type: 'nope' }] });

    expect(res).toMatchObject({ isError: true, data: { code: 'VALIDATION_ERROR' } });
    expect(await (await col('forms')).countDocuments()).toBe(0);
  });

  it('get_stats devuelve lo mismo que REST, también con segmento', async () => {
    const { key, app, owner, form } = await setup();
    const { id, submit } = await form();
    await submit(answers);
    await submit({ ...answers, plan: 'free', age: 50 });
    const segment = { fieldKey: 'plan', op: 'eq', value: 'pro' };

    for (const [args, query] of [
      [{}, {}],
      [
        { segment, granularity: 'week' },
        { segment: JSON.stringify(segment), granularity: 'week' },
      ],
    ] as const) {
      const rest = await request(app)
        .get(`/v1/forms/${id}/stats`)
        .query(query)
        .set(owner.headers)
        .expect(200);
      const mcp = await call(key, 'get_stats', { formId: id, ...args });
      expect(mcp.isError).toBe(false);
      expect(mcp.data).toEqual(rest.body);
    }
  });

  it('un segmento con operadores o campos sensibles → INVALID_SEGMENT', async () => {
    const { key, form } = await setup();
    const { id } = await form();

    for (const segment of [{ $where: '1' }, { fieldKey: 'email', op: 'answered' }]) {
      const res = await call(key, 'get_stats', { formId: id, segment });
      expect(res).toMatchObject({ isError: true, data: { code: 'INVALID_SEGMENT' } });
    }
  });

  it('list_responses no incluye ni las claves ni los valores sensibles', async () => {
    const { key, form } = await setup();
    const { id, submit } = await form();
    await submit(answers);

    const res = await call(key, 'list_responses', { formId: id });

    expect(res.data).toMatchObject({ items: [{ answers: { name: 'Ana', plan: 'pro', age: 30 } }] });
    const stored = await (await col('responses')).findOne({});
    const sealed = Object.values((stored?.sensitive ?? {}) as Record<string, string>);
    expect(sealed.length).toBeGreaterThan(0);
    for (const secret of ['"sensitive"', '"email"', '"phone"', answers.email, '1234', ...sealed]) {
      expect(res.raw).not.toContain(secret);
    }
  });

  it('la org A no ve ni toca los formularios de la org B', async () => {
    const a = await setup();
    const b = await setup();
    const { id } = await b.form();

    for (const name of ['get_stats', 'list_responses', 'publish_version']) {
      const res = await call(a.key, name, { formId: id });
      expect(res).toMatchObject({ isError: true, data: { code: 'NOT_FOUND' } });
    }
    expect((await call(a.key, 'list_forms')).data).toMatchObject({ items: [] });
  });
});

describe('/mcp: tools de plataforma', () => {
  it('lista pendientes, aprueba y suspende dejando audit', async () => {
    const orgId = await insertOrg('pending');
    const { key, userId } = await platformKey();

    const pending = await call(key, 'list_pending_orgs');
    expect(pending.data).toMatchObject({ items: [{ id: orgId, status: 'pending' }] });
    const approved = await call(key, 'approve_org', { orgId });
    expect((approved.data as { ownerInviteUrl: string }).ownerInviteUrl).toContain('http');
    const suspended = await call(key, 'suspend_org', { orgId });
    expect(suspended.data).toMatchObject({ id: orgId, status: 'suspended' });
    expect(suspended.raw).not.toContain('encryptedDek');

    const log = await (await col('audit_log')).find({ orgId: new ObjectId(orgId) }).toArray();
    expect(log).toMatchObject([
      { actorId: userId, actorKind: 'platform', action: 'org.approve' },
      { actorId: userId, actorKind: 'platform', action: 'org.suspend' },
    ]);
  });

  it('platform_stats y errores del service', async () => {
    await insertOrg();
    const { key } = await platformKey();

    expect((await call(key, 'platform_stats')).data).toMatchObject({
      orgsByStatus: { active: 1 },
    });
    const missing = await call(key, 'approve_org', { orgId: new ObjectId().toHexString() });
    expect(missing).toMatchObject({ isError: true, data: { code: 'NOT_FOUND' } });
  });
});
