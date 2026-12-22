export type Role = 'owner' | 'editor' | 'viewer';

export type TokenKind = 'org' | 'platform';

/** Identidad de la petición autenticada. La rellena `requireAuth`. */
export interface RequestContext {
  userId: string;
  kind: TokenKind;
  orgId?: string;
  role?: Role;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- así se amplía Request en Express.
  namespace Express {
    interface Request {
      ctx?: RequestContext;
    }
  }
}
