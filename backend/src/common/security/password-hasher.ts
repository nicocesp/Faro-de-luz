import { Injectable, Logger } from '@nestjs/common';
import * as argon2 from 'argon2';

/**
 * Parámetros Argon2id. Corresponden a una de las configuraciones mínimas de la
 * hoja OWASP Password Storage (m=19 MiB, t=2, p=1). Con una sola instancia y
 * login limitado a 5 intentos por IP/cuenta cada 15 min, 19 MiB por cálculo
 * (~30 ms en el contenedor de desarrollo) es asumible sin riesgo de agotar
 * memoria. Subirlos en el futuro no rompe nada: `needsRehash` migra el hash al
 * siguiente inicio de sesión correcto.
 */
export const ARGON2ID_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

/**
 * Frontera de hash de contraseñas (DIP): los casos de uso dependen de esta
 * clase abstracta y las pruebas unitarias pueden sustituirla.
 */
export abstract class PasswordHasher {
  abstract hash(password: string): Promise<string>;
  /** false si no coincide o si el hash guardado está dañado (nunca lanza). */
  abstract verify(hash: string, password: string): Promise<boolean>;
  abstract needsRehash(hash: string): boolean;
  /**
   * Verificación de relleno para cuentas inexistentes o sin contraseña: consume
   * el mismo coste que una real para reducir diferencias de tiempo observables.
   */
  abstract verifyDummy(password: string): Promise<void>;
}

@Injectable()
export class Argon2PasswordHasher extends PasswordHasher {
  private readonly logger = new Logger('PasswordHasher');
  private dummyHash: Promise<string> | undefined;

  async hash(password: string): Promise<string> {
    return argon2.hash(password, ARGON2ID_OPTIONS);
  }

  async verify(stored: string, password: string): Promise<boolean> {
    if (!stored.startsWith('$argon2id$')) {
      // Nunca se registra el hash ni la contraseña.
      this.logger.warn('Hash de contraseña con formato no admitido');
      return false;
    }
    try {
      return await argon2.verify(stored, password);
    } catch {
      this.logger.warn('Hash de contraseña dañado o ilegible');
      return false;
    }
  }

  needsRehash(stored: string): boolean {
    try {
      return argon2.needsRehash(stored, ARGON2ID_OPTIONS);
    } catch {
      return true;
    }
  }

  async verifyDummy(password: string): Promise<void> {
    this.dummyHash ??= argon2.hash('relleno-de-tiempo-constante', ARGON2ID_OPTIONS);
    await this.verify(await this.dummyHash, password);
  }
}
