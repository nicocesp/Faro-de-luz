import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../config/app-config.js';
import { ApiException, ErrorCode } from '../errors/api-error.js';

interface Bucket {
  count: number;
  resetAt: number;
}

/** Reloj inyectable para probar la expiración sin esperar. */
export const LIMITER_CLOCK = Symbol('LIMITER_CLOCK');
export type Clock = () => number;

/**
 * Límite de intentos en memoria para una única instancia NestJS (DOC-15 §4).
 * Ventana fija por clave: cada clave admite `max` intentos por ventana. Las
 * claves llevan prefijo de propósito y dimensión, p. ej. `login:ip:203.0.113.5`
 * o `login:account:<correo normalizado>`, de modo que los buckets son
 * independientes. Memoria acotada: con `maxEntries` alcanzado se purgan las
 * entradas vencidas y, si no basta, la más antigua (orden de inserción).
 * Reiniciar el proceso vacía los contadores (aceptado en DOC-15).
 */
@Injectable()
export class AttemptLimiter {
  private readonly buckets = new Map<string, Bucket>();
  private readonly max: number;
  private readonly windowMs: number;
  private readonly maxEntries: number;

  constructor(
    @Inject(APP_CONFIG) config: AppConfig,
    @Inject(LIMITER_CLOCK) private readonly now: Clock,
  ) {
    ({
      max: this.max,
      windowMs: this.windowMs,
      maxEntries: this.maxEntries,
    } = config.security.authRateLimit);
  }

  /**
   * Registra un intento en todas las claves y lanza 429 con Retry-After si
   * alguna ya agotó su cupo. Se cuenta antes de verificar credenciales, así
   * que el resultado no depende de que la cuenta exista.
   */
  consume(keys: readonly string[]): void {
    const now = this.now();
    let retryAfterMs = 0;
    for (const key of keys) {
      const bucket = this.bucketFor(key, now);
      if (bucket.count >= this.max) {
        retryAfterMs = Math.max(retryAfterMs, bucket.resetAt - now);
      } else {
        bucket.count += 1;
      }
    }
    if (retryAfterMs > 0) {
      throw new RateLimitedException(Math.max(1, Math.ceil(retryAfterMs / 1000)));
    }
  }

  /** Olvida una clave (p. ej. la cuenta tras un inicio de sesión correcto). */
  reset(key: string): void {
    this.buckets.delete(key);
  }

  /** Número de claves vivas en memoria (para pruebas y diagnóstico). */
  get size(): number {
    return this.buckets.size;
  }

  private bucketFor(key: string, now: number): Bucket {
    const existing = this.buckets.get(key);
    if (existing && existing.resetAt > now) return existing;
    if (existing) this.buckets.delete(key);
    if (this.buckets.size >= this.maxEntries) this.evict(now);
    const bucket = { count: 0, resetAt: now + this.windowMs };
    this.buckets.set(key, bucket);
    return bucket;
  }

  private evict(now: number): void {
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) this.buckets.delete(key);
    }
    while (this.buckets.size >= this.maxEntries) {
      const oldest = this.buckets.keys().next();
      if (oldest.done) break;
      this.buckets.delete(oldest.value);
    }
  }
}

/** 429 RATE_LIMITED; el filtro global añade la cabecera Retry-After. */
export class RateLimitedException extends ApiException {
  constructor(private readonly waitSeconds: number) {
    super(
      429,
      ErrorCode.RATE_LIMITED,
      'Demasiados intentos. Espera unos minutos y vuelve a intentarlo.',
    );
  }

  override get retryAfterSeconds(): number {
    return this.waitSeconds;
  }
}
