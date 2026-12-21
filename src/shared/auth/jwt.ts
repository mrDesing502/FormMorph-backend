import { jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';
import { env } from '../../config/env.js';
import type { Role, TokenKind } from '../context.js';
import { unauthorized } from '../errors.js';

const ALGORITHM = 'HS256';
const EXPIRES_IN = '15m';
const secret = new TextEncoder().encode(env.JWT_SECRET);

export interface AccessTokenInput {
  sub: string;
  kind: TokenKind;
  orgId?: string;
  role?: Role;
}

// Un token de organización siempre lleva orgId y rol; uno de plataforma, ninguno de los dos.
const payloadSchema = z.discriminatedUnion('kind', [
  z.object({
    sub: z.string().min(1),
    kind: z.literal('org'),
    orgId: z.string().min(1),
    role: z.enum(['owner', 'editor', 'viewer']),
  }),
  z.object({
    sub: z.string().min(1),
    kind: z.literal('platform'),
    orgId: z.never().optional(),
    role: z.never().optional(),
  }),
]);

export type AccessTokenPayload = z.infer<typeof payloadSchema>;

export async function signAccessToken(input: AccessTokenInput): Promise<string> {
  const { sub, ...claims } = payloadSchema.parse(input);
  return new SignJWT(claims)
    .setProtectedHeader({ alg: ALGORITHM })
    .setSubject(sub)
    .setIssuedAt()
    .setExpirationTime(EXPIRES_IN)
    .sign(secret);
}

/** Lanza 401 si la firma, la expiración o el contenido no son válidos. */
export async function verifyAccessToken(token: string): Promise<AccessTokenPayload> {
  try {
    const { payload } = await jwtVerify(token, secret, {
      algorithms: [ALGORITHM],
      requiredClaims: ['sub', 'exp'],
    });
    return payloadSchema.parse(payload);
  } catch {
    throw unauthorized('Token inválido o vencido');
  }
}
