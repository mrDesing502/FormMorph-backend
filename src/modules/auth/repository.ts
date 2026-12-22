import type { Collection, ObjectId, WithId } from 'mongodb';
import { getDb } from '../../shared/db.js';

export interface User {
  name: string;
  email: string;
  passwordHash: string;
  createdAt: Date;
}

// Un usuario puede pertenecer a varias organizaciones: el vínculo está en `memberships`.
async function collection(): Promise<Collection<User>> {
  return (await getDb()).collection<User>('users');
}

export async function findUserByEmail(email: string): Promise<WithId<User> | null> {
  return (await collection()).findOne({ email });
}

export async function insertUser(user: User): Promise<ObjectId> {
  const { insertedId } = await (await collection()).insertOne({ ...user });
  return insertedId;
}

/** Sin `passwordHash`: es para mostrar. */
export async function findUserProfiles(
  ids: ObjectId[],
): Promise<WithId<Pick<User, 'name' | 'email'>>[]> {
  return (await collection())
    .find({ _id: { $in: ids } }, { projection: { name: 1, email: 1 } })
    .toArray();
}
