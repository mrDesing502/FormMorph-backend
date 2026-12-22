import { createHash } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { TOTP, URI } from 'otpauth';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { createSuperadmin } from '../../src/modules/platform/service.js';
import { signAccessToken } from '../../src/shared/auth/jwt.js';
import { getOrgDek, openWithKek } from '../../src/shared/crypto/envelope.js';
import { getDb } from '../../src/shared/db.js';
import { clearDb, startTestDb, stopTestDb } from '../helpers/db.js';

beforeAll(startTestDb);
afterAll(stopTestDb);
beforeEach(clearDb);

const EMAIL = 'admin@example.com';
const PASSWORD = 'clave-de-prueba-larga';
const HOUR_MS = 60 * 60 * 1000;

interface ResBody {
  token: string;
  ownerInviteUrl: string;
  status: string;
  items: { id: string; status: string }[];
  nextCursor: string | null;
  error: { code: string };
}

const col = async (name: string) => (await getDb()).collection(name);

async function seedAdmin(): Promise<TOTP> {
  const uri = await createSuperadmin(EMAIL, PASSWORD);
  return URI.parse(uri ?? '') as TOTP;
}

const login = (body: object, app = createApp()) =>
  request(app).post('/v1/platform/auth/login').send(body);

const adminToken = () => signAccessToken({ sub: new ObjectId().toHexString(), kind: 'platform' });

async function api(method: 'get' | 'post' | 'patch', path: string, body?: object, token?: string) {
  const agent = request(createApp());
  const req = agent[method](`/v1/platform/orgs${path}`).set('Authorization', `Bearer ${token ?? (await adminToken())}`);
  const res = await (body ? req.send(body) : req);
  return { status: res.status, body: res.body as ResBody };
}

async function insertOrg(status = 'pending'): Promise<string> {
  const { insertedId } = await (await col('orgs')).insertOne({
    orgName: 'Clínica Norte',
    industry: 'salud',
    contactName: 'Ana Pérez',
    contactEmail: 'ana@example.com',
    contactPhone: '+52 55 1234 5678',
    status,
    limits: { maxForms: 20, maxResponsesPerMonth: 5000 },
    createdAt: new Date(),
    encryptedDek: 'no-debe-salir',
  });
  return insertedId.toHexString();
}

const orgStatus = async (id: string) =>
  (await (await col('orgs')).findOne({ _id: new ObjectId(id) }))?.status as string;

describe('seed del superadmin', () => {
  it('guarda el hash y no sobrescribe ni reimprime si ya existe', async () => {
    const uri = await createSuperadmin(EMAIL, PASSWORD);
    expect(uri).toMatch(/^otpauth:\/\/totp\//);
    const saved = await (await col('platform_users')).findOne({ email: EMAIL });
    expect(saved?.passwordHash).toMatch(/^scrypt\$/);
    const { secret } = URI.parse(uri ?? '') as TOTP;
    expect(saved?.totpSecret).toMatch(/^v1\./);
    expect(JSON.stringify(saved)).not.toContain(secret.base32);
    expect(openWithKek(saved?.totpSecret as string, saved?.kekVersion as number)).toBe(
      secret.base32,
    );

    expect(await createSuperadmin(EMAIL, 'otra-clave-distinta')).toBeNull();
    const users = await (await col('platform_users')).find().toArray();
    expect(users).toEqual([saved]);
  });
});

describe('POST /v1/platform/auth/login', () => {
  it('con contraseña y TOTP correctos devuelve un token que sirve', async () => {
    const totp = await seedAdmin();
    const res = await login({ email: ' ADMIN@example.com', password: PASSWORD, totp: totp.generate() });

    expect(res.status).toBe(200);
    const { token } = res.body as ResBody;
    expect((await api('get', '', undefined, token)).status).toBe(200);
  });

  it('responde el mismo 401 sin revelar qué falló', async () => {
    const totp = await seedAdmin();
    const good = totp.generate();
    // Código fuera de la ventana de ±1 periodo.
    const old = totp.generate({ timestamp: Date.now() - 5 * 60 * 1000 });
    const attempts = [
      { email: EMAIL, password: PASSWORD },
      { email: EMAIL, password: PASSWORD, totp: old },
      { email: EMAIL, password: PASSWORD, totp: 'abcdef' },
      { email: EMAIL, password: 'incorrecta', totp: good },
      { email: 'nadie@example.com', password: PASSWORD, totp: good },
    ];

    const bodies = [];
    for (const attempt of attempts) {
      const res = await login(attempt);
      expect(res.status).toBe(401);
      bodies.push(res.body as unknown);
    }
    expect(new Set(bodies.map((body) => JSON.stringify(body))).size).toBe(1);
    expect(bodies[0]).toMatchObject({ error: { code: 'INVALID_CREDENTIALS' } });
  });

  it('el 6.º intento en un minuto responde 429', async () => {
    const app = createApp();
    for (let i = 0; i < 5; i += 1) {
      expect((await login({ email: EMAIL, password: 'x' }, app)).status).toBe(401);
    }
    expect((await login({ email: EMAIL, password: 'x' }, app)).status).toBe(429);
  });
});

describe('/v1/platform/orgs', () => {
  it('rechaza sin token y con token de organización', async () => {
    const id = await insertOrg();
    const orgToken = await signAccessToken({
      sub: 'u1',
      kind: 'org',
      orgId: id,
      role: 'owner',
    });

    expect((await request(createApp()).get('/v1/platform/orgs')).status).toBe(401);
    expect((await api('get', '', undefined, orgToken)).status).toBe(401);
    expect((await api('post', `/${id}/approve`, undefined, orgToken)).status).toBe(401);
    expect(await orgStatus(id)).toBe('pending');
  });

  it('lista por status con cursor y sin campos internos', async () => {
    const first = await insertOrg();
    const second = await insertOrg();
    await insertOrg('active');

    const page = await api('get', '?status=pending&limit=1');
    expect(page.body.items.map((org) => org.id)).toEqual([second]);
    expect(page.body.nextCursor).toBe(second);
    expect(page.body.items[0]).not.toHaveProperty('encryptedDek');

    const next = await api('get', `?status=pending&limit=1&cursor=${second}`);
    expect(next.body.items.map((org) => org.id)).toEqual([first]);
    expect(next.body.nextCursor).toBeNull();

    expect((await api('get', '?status=otro')).status).toBe(400);
  });

  it('aprobar activa la org, crea la invitación y la audita', async () => {
    const id = await insertOrg();
    const actorId = new ObjectId().toHexString();
    const token = await signAccessToken({ sub: actorId, kind: 'platform' });
    const before = Date.now();

    const res = await api('post', `/${id}/approve`, undefined, token);

    expect(res.status).toBe(200);
    expect(await orgStatus(id)).toBe('active');
    const url = res.body.ownerInviteUrl;
    expect(url).toMatch(/^http:\/\/localhost:5173\/invites\/[\w-]{43}$/);
    const inviteToken = url.split('/').at(-1) ?? '';

    const invites = await (await col('invites')).find().toArray();
    expect(invites).toHaveLength(1);
    expect(invites[0]).toMatchObject({
      orgId: new ObjectId(id),
      role: 'owner',
      createdBy: actorId,
      usedAt: null,
      tokenHash: createHash('sha256').update(inviteToken).digest('hex'),
    });
    expect(JSON.stringify(invites)).not.toContain(inviteToken);
    const expiresAt = (invites[0]?.expiresAt as Date).getTime();
    expect(expiresAt).toBeGreaterThanOrEqual(before + 72 * HOUR_MS);
    expect(expiresAt).toBeLessThanOrEqual(Date.now() + 72 * HOUR_MS);

    const log = await (await col('audit_log')).find().toArray();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      orgId: new ObjectId(id),
      actorId,
      actorKind: 'platform',
      action: 'org.approve',
      resourceType: 'org',
      resourceId: id,
    });
    expect(log[0]?.at).toBeInstanceOf(Date);
  });

  it('aprobar guarda la DEK cifrada y no la devuelve', async () => {
    const id = await insertOrg();

    const res = await api('post', `/${id}/approve`);

    expect(Object.keys(res.body)).toEqual(['ownerInviteUrl']);
    const org = await (await col('orgs')).findOne({ _id: new ObjectId(id) });
    expect(org?.kekVersion).toBe(1);
    expect(org?.encryptedDek).toMatch(/^v1\./);
    expect(
      getOrgDek({
        _id: id,
        encryptedDek: org?.encryptedDek as string,
        kekVersion: org?.kekVersion as number,
      }),
    ).toHaveLength(32);
  });

  it('aprobar dos veces responde 409 y no crea otra invitación', async () => {
    const id = await insertOrg();
    await api('post', `/${id}/approve`);

    const res = await api('post', `/${id}/approve`);

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INVALID_ORG_STATUS');
    expect(await (await col('invites')).countDocuments()).toBe(1);
    expect(await (await col('audit_log')).countDocuments()).toBe(1);
  });

  it('reject guarda el motivo y exige reason', async () => {
    const id = await insertOrg();
    expect((await api('post', `/${id}/reject`, {})).status).toBe(400);

    const res = await api('post', `/${id}/reject`, { reason: 'Datos falsos' });

    expect(res.body).toMatchObject({ status: 'rejected', rejectionReason: 'Datos falsos' });
    expect((await api('post', `/${id}/approve`)).status).toBe(409);
    expect(JSON.stringify(await (await col('audit_log')).find().toArray())).not.toContain('falsos');
  });

  it('suspend y reactivate solo desde el estado correcto', async () => {
    const id = await insertOrg('active');

    expect((await api('post', `/${id}/reactivate`)).status).toBe(409);
    expect((await api('post', `/${id}/suspend`)).body.status).toBe('suspended');
    expect((await api('post', `/${id}/suspend`)).status).toBe(409);
    expect((await api('post', `/${id}/reactivate`)).body.status).toBe('active');
    const log = await (await col('audit_log')).find().toArray();
    expect(log.map((entry) => entry.action as string)).toEqual(['org.suspend', 'org.reactivate']);
  });

  it('cambia límites validados', async () => {
    const id = await insertOrg('active');

    for (const body of [{}, { maxForms: -1 }, { maxForms: '5' }, { otro: 1 }]) {
      expect((await api('patch', `/${id}/limits`, body)).status).toBe(400);
    }
    const res = await api('patch', `/${id}/limits`, { maxForms: 50 });

    expect(res.body).toMatchObject({ limits: { maxForms: 50, maxResponsesPerMonth: 5000 } });
    expect(await (await col('audit_log')).countDocuments()).toBe(1);
  });

  it('id inexistente, ajeno o inválido responde 404', async () => {
    await insertOrg();
    for (const id of [new ObjectId().toHexString(), 'no-es-un-id']) {
      expect((await api('post', `/${id}/approve`)).status).toBe(404);
      expect((await api('post', `/${id}/suspend`)).status).toBe(404);
      expect((await api('patch', `/${id}/limits`, { maxForms: 1 })).status).toBe(404);
    }
    expect(await (await col('audit_log')).countDocuments()).toBe(0);
  });
});
