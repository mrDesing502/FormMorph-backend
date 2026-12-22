import { ObjectId } from 'mongodb';
import type { Role } from '../../src/shared/context.js';
import { signAccessToken } from '../../src/shared/auth/jwt.js';
import { hashPassword } from '../../src/shared/crypto/password.js';
import { getDb } from '../../src/shared/db.js';

export const PASSWORD = 'clave-de-prueba-larga';

export const col = async (name: string) => (await getDb()).collection(name);

export async function insertOrg(status = 'active'): Promise<string> {
  const { insertedId } = await (await col('orgs')).insertOne({ orgName: 'Norte', status });
  return insertedId.toHexString();
}

export async function insertMember(orgId: string, role: Role, email = `${role}@example.com`) {
  const { insertedId } = await (await col('users')).insertOne({
    name: role,
    email,
    passwordHash: await hashPassword(PASSWORD),
    createdAt: new Date(),
  });
  await (await col('memberships')).insertOne({
    orgId: new ObjectId(orgId),
    userId: insertedId,
    role,
    createdAt: new Date(),
  });
  const userId = insertedId.toHexString();
  return { userId, email, token: await signAccessToken({ sub: userId, kind: 'org', orgId, role }) };
}
