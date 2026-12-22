import type { RoleCode } from '../../../generated/prisma/client.js';

/** Identidad resuelta en cada solicitud protegida a partir de la cookie. */
export interface AuthContext {
  readonly sessionId: string;
  readonly userId: string;
  readonly email: string;
  readonly displayName: string;
  readonly role: RoleCode;
  /** Permisos efectivos vigentes, leídos de la base en esta solicitud. */
  readonly permissions: ReadonlySet<string>;
  readonly expiresAt: Date;
}

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthContext;
  }
}
