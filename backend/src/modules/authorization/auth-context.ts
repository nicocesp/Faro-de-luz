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

/** Duraciones aprobadas en DOC-15 §4 (TTL inicial propuesto). */
export const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
export const INVITATION_TTL_MS = 48 * 60 * 60 * 1000;
export const RECOVERY_TTL_MS = 30 * 60 * 1000;
