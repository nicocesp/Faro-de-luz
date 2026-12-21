import { createHmac } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../config/app-config.js';
import { safeEqual } from '../../common/security/secret-token.js';

/**
 * Token anti-CSRF sin estado (DOC-15 §4): HMAC-SHA256 del id de sesión con un
 * secreto de servidor. Queda ligado a la sesión (no sirve para otra) y deja de
 * funcionar cuando la sesión se revoca o vence, porque la sesión se valida antes.
 */
@Injectable()
export class CsrfService {
  private readonly secret: string;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.secret = config.security.csrfSecret;
  }

  tokenFor(sessionId: string): string {
    return createHmac('sha256', this.secret).update(`csrf:v1:${sessionId}`).digest('base64url');
  }

  isValid(sessionId: string, candidate: unknown): boolean {
    return (
      typeof candidate === 'string' &&
      candidate.length <= 256 &&
      safeEqual(this.tokenFor(sessionId), candidate)
    );
  }
}
