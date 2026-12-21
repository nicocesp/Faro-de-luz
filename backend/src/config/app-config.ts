import { randomBytes } from 'node:crypto';
import { envSchema, type LogLevel } from './env.schema.js';

/** Configuración técnica validada y de solo lectura que consumen los módulos. */
export interface AppConfig {
  readonly environment: 'development' | 'test' | 'production';
  readonly host: string;
  readonly port: number;
  readonly logLevel: LogLevel;
  readonly allowedOrigins: readonly string[];
  /** false, número de saltos o lista de IP/CIDR de proxies de confianza. */
  readonly trustProxy: false | number | readonly string[];
  readonly http: {
    readonly bodyLimitBytes: number;
    readonly requestTimeoutMs: number;
  };
  readonly rateLimit: {
    readonly ttlMs: number;
    readonly max: number;
  };
  readonly database: DatabaseConfig;
  readonly security: SecurityConfig;
  readonly mail: MailConfig;
}

/** Seguridad de acceso (Fase 03). `csrfSecret` es secreto: nunca registrarlo. */
export interface SecurityConfig {
  readonly csrfSecret: string;
  /** Origen público del portal/CMS para construir enlaces de correo. */
  readonly publicAppUrl: string;
  readonly authRateLimit: {
    readonly max: number;
    readonly windowMs: number;
    readonly maxEntries: number;
  };
}

/** Correo transaccional. `resendApiKey` es secreto: nunca registrarlo. */
export type MailConfig =
  | {
      readonly transport: 'resend';
      readonly from: string;
      readonly resendApiKey: string;
      readonly timeoutMs: number;
    }
  | { readonly transport: 'file'; readonly directory: string; readonly from: string };

/** Conexión a PostgreSQL. `url` contiene la contraseña: nunca registrarla. */
export interface DatabaseConfig {
  readonly url: string;
  readonly poolMax: number;
}

/** Token de inyección de la configuración (no hay clase concreta que inyectar). */
export const APP_CONFIG = Symbol('APP_CONFIG');

export class ConfigValidationError extends Error {
  constructor(readonly issues: readonly string[]) {
    super(`Configuración inválida:\n- ${issues.join('\n- ')}`);
    this.name = 'ConfigValidationError';
  }
}

/**
 * Valida las variables de entorno y construye la configuración. Falla al
 * iniciar si falta o es incorrecta alguna variable. Los mensajes nombran la
 * variable, nunca su valor, para no filtrar secretos en los registros.
 */
export function loadConfig(env: NodeJS.ProcessEnv): AppConfig {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    throw new ConfigValidationError(
      result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`),
    );
  }
  const e = result.data;
  return Object.freeze({
    environment: e.NODE_ENV,
    host: e.HOST,
    port: e.PORT,
    logLevel: e.LOG_LEVEL,
    allowedOrigins: Object.freeze([...e.ALLOWED_ORIGINS]),
    trustProxy: Array.isArray(e.TRUST_PROXY) ? Object.freeze([...e.TRUST_PROXY]) : e.TRUST_PROXY,
    http: Object.freeze({
      bodyLimitBytes: e.BODY_LIMIT_BYTES,
      requestTimeoutMs: e.REQUEST_TIMEOUT_MS,
    }),
    rateLimit: Object.freeze({ ttlMs: e.RATE_LIMIT_TTL_MS, max: e.RATE_LIMIT_MAX }),
    database: Object.freeze({ url: e.DATABASE_URL, poolMax: e.DATABASE_POOL_MAX }),
    security: Object.freeze({
      // Fuera de producción, sin CSRF_SECRET se genera uno aleatorio por proceso:
      // los tokens CSRF dejan de valer al reiniciar (el CMS los vuelve a pedir).
      csrfSecret: e.CSRF_SECRET ?? randomBytes(32).toString('base64url'),
      // El esquema garantiza que existe y pertenece a ALLOWED_ORIGINS.
      publicAppUrl: e.PUBLIC_APP_URL ?? e.ALLOWED_ORIGINS[0] ?? '',
      authRateLimit: Object.freeze({
        max: e.AUTH_RATE_LIMIT_MAX,
        windowMs: e.AUTH_RATE_LIMIT_WINDOW_MS,
        maxEntries: e.AUTH_RATE_LIMIT_MAX_ENTRIES,
      }),
    }),
    mail: Object.freeze(
      e.MAIL_TRANSPORT === 'resend'
        ? {
            transport: 'resend' as const,
            from: e.MAIL_FROM ?? '',
            resendApiKey: e.RESEND_API_KEY ?? '',
            timeoutMs: e.MAIL_TIMEOUT_MS,
          }
        : {
            transport: 'file' as const,
            directory: e.MAIL_FILE_DIR,
            from: e.MAIL_FROM ?? 'Faro de Luz <no-responder@localhost.invalid>',
          },
    ),
  });
}
