import type { Collection, WithId } from 'mongodb';
import { getDb } from '../../shared/db.js';

export interface PlatformUser {
  email: string;
  passwordHash: string;
  /** Cifrado con la KEK de `kekVersion`. */
  totpSecret: string;
  kekVersion: number;
  createdAt: Date;
}

// Usuarios de plataforma: no pertenecen a ninguna organización.
async function collection(): Promise<Collection<PlatformUser>> {
  return (await getDb()).collection<PlatformUser>('platform_users');
}

export async function findPlatformUserByEmail(
  email: string,
): Promise<WithId<PlatformUser> | null> {
  return (await collection()).findOne({ email });
}

export async function insertPlatformUser(user: PlatformUser): Promise<void> {
  await (await collection()).insertOne({ ...user });
}
