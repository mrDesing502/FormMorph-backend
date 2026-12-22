import { ObjectId } from 'mongodb';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { signAccessToken } from '../../src/shared/auth/jwt.js';
import type { Role } from '../../src/shared/context.js';
import { clearDb, startTestDb, stopTestDb } from '../helpers/db.js';
import { col, insertMember, insertOrg } from '../helpers/members.js';

beforeAll(startTestDb);
afterAll(stopTestDb);
beforeEach(clearDb);

const LIMITS = { maxForms: 20, maxResponsesPerMonth: 5000 };

async function setup(orgName = 'Norte', extra: object = {}, role: Role = 'owner') {
  const orgId = await insertOrg();
  await (await col('orgs')).updateOne(
    { _id: new ObjectId(orgId) },
    {
      $set: {
        orgName,
        industry: 'salud',
        limits: LIMITS,
        contactName: 'Ana Pérez',
        contactEmail: `${orgName}@example.com`,
        contactPhone: '+502 5555 5555',
        encryptedDek: 'dek-secreta',
        kekVersion: 1,
        createdAt: new Date(),
        ...extra,
      },
    },
  );
  const member = await insertMember(orgId, role, `${orgName}-${role}@example.com`);
  return { orgId, ...member };
}

const get = (token?: string) => {
  const req = request(createApp()).get('/v1/org');
  return token ? req.set('Authorization', `Bearer ${token}`) : req;
};

describe('GET /v1/org', () => {
  it.each<Role>(['owner', 'editor', 'viewer'])('%s ve solo los campos públicos', async (role) => {
    const { orgId, token } = await setup('Norte', {}, role);

    const res = await get(token).expect(200);

    expect(res.body).toStrictEqual({
      id: orgId,
      orgName: 'Norte',
      industry: 'salud',
      limits: LIMITS,
      retentionDays: null,
    });
    expect(res.text).not.toContain('dek-secreta');
  });

  it('devuelve retentionDays configurado y descarta claves extra de limits', async () => {
    const { token } = await setup('Norte', {
      retentionDays: 90,
      limits: { ...LIMITS, interno: 'x' },
    });

    const res = await get(token).expect(200);

    expect(res.body).toMatchObject({ retentionDays: 90 });
    expect((res.body as { limits: unknown }).limits).toStrictEqual(LIMITS);
  });

  it('cada organización ve solo la suya, ignorando lo que pida la petición', async () => {
    const norte = await setup('Norte');
    const sur = await setup('Sur');

    const a = await get(norte.token).query({ orgId: sur.orgId }).expect(200);
    const b = await get(sur.token).expect(200);

    expect(a.body).toMatchObject({ id: norte.orgId, orgName: 'Norte' });
    expect(b.body).toMatchObject({ id: sur.orgId, orgName: 'Sur' });
  });

  it('401 sin token o con token de plataforma', async () => {
    const platform = await signAccessToken({ sub: new ObjectId().toHexString(), kind: 'platform' });

    for (const res of [await get(), await get(platform)]) {
      expect(res.status).toBe(401);
      expect(res.body).toMatchObject({ error: { code: 'UNAUTHORIZED' } });
    }
  });

  it('404 si la organización del token no existe', async () => {
    const { orgId, token } = await setup();
    await (await col('orgs')).deleteOne({ _id: new ObjectId(orgId) });

    const res = await get(token).expect(404);

    expect(res.body).toMatchObject({ error: { code: 'NOT_FOUND' } });
  });
});
