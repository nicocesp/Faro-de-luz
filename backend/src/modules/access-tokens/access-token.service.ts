import { Injectable } from '@nestjs/common';
import type { AccessTokenKind } from '../../../generated/prisma/client.js';
import type { Db, Tx } from '../../infrastructure/persistence/db.js';
import { generateSecretToken, sha256Hex } from '../../common/security/secret-token.js';

/** Vigencias aprobadas: invitación 48 h, recuperación 30 min (DOC-15 §4). */
export const ACCESS_TOKEN_TTL_MS: Readonly<Record<AccessTokenKind, number>> = {
  INVITATION: 48 * 60 * 60 * 1000,
  RECOVERY: 30 * 60 * 1000,
};

export interface IssuedAccessToken {
  readonly id: string;
  /** Secreto en claro: solo viaja en el enlace del correo, nunca se guarda. */
  readonly token: string;
}

export interface LockedAccessToken {
  readonly id: string;
  readonly userId: string;
  readonly issuedBy: string | null;
}

/**
 * Emisión y consumo de tokens de un solo uso sobre `access_tokens`. Se guarda
 * solo la huella SHA-256. Emitir revoca antes cualquier token abierto del mismo
 * tipo y destinatario, incluso vencido (índice único parcial
 * access_tokens_open_user_kind_key). Consumir bloquea la fila (FOR UPDATE):
 * de dos consumos simultáneos, solo uno la encuentra abierta.
 */
@Injectable()
export class AccessTokenService {
  async issue(
    tx: Tx,
    input: { userId: string; kind: AccessTokenKind; issuedBy: string | null; now: Date },
  ): Promise<IssuedAccessToken> {
    await tx.accessToken.updateMany({
      where: { userId: input.userId, kind: input.kind, consumedAt: null, revokedAt: null },
      data: { revokedAt: input.now },
    });
    const token = generateSecretToken();
    const created = await tx.accessToken.create({
      data: {
        userId: input.userId,
        kind: input.kind,
        issuedBy: input.issuedBy,
        tokenHash: sha256Hex(token),
        createdAt: input.now,
        expiresAt: new Date(input.now.getTime() + ACCESS_TOKEN_TTL_MS[input.kind]),
      },
      select: { id: true },
    });
    return { id: created.id, token };
  }

  /** Bloquea el token si es del tipo pedido, está abierto y vigente; si no, null. */
  async lockUsable(
    tx: Tx,
    token: string,
    kind: AccessTokenKind,
    now: Date,
  ): Promise<LockedAccessToken | null> {
    const rows = await tx.$queryRaw<
      {
        id: string;
        user_id: string;
        issued_by: string | null;
        kind: AccessTokenKind;
        expires_at: Date;
        consumed_at: Date | null;
        revoked_at: Date | null;
      }[]
    >`SELECT id, user_id, issued_by, kind::text AS kind, expires_at, consumed_at, revoked_at
      FROM access_tokens WHERE token_hash = ${sha256Hex(token)} FOR UPDATE`;
    const row = rows[0];
    if (
      row?.kind !== kind ||
      row.consumed_at !== null ||
      row.revoked_at !== null ||
      row.expires_at <= now
    ) {
      return null;
    }
    return { id: row.id, userId: row.user_id, issuedBy: row.issued_by };
  }

  async consume(tx: Tx, id: string, now: Date): Promise<void> {
    await tx.accessToken.update({ where: { id }, data: { consumedAt: now } });
  }

  async revoke(db: Db, id: string, now: Date): Promise<void> {
    await db.accessToken.updateMany({
      where: { id, consumedAt: null, revokedAt: null },
      data: { revokedAt: now },
    });
  }
}
