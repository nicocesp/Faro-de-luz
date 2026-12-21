import { envSchema, type LogLevel } from './env.schema.js';

/** Configuración técnica validada y de solo lectura que consumen los módulos. */
export interface AppConfig {
  readonly environment: 'development' | 'test' | 'production';
  readonly host: string;
  readonly port: number;
  readonly logLevel: LogLevel;
  readonly allowedOrigins: readonly string[];
  readonly trustProxy: boolean;
  readonly http: {
    readonly bodyLimitBytes: number;
    readonly requestTimeoutMs: number;
  };
  readonly rateLimit: {
    readonly ttlMs: number;
    readonly max: number;
  };
  readonly database: DatabaseConfig;
}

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
    trustProxy: e.TRUST_PROXY,
    http: Object.freeze({
      bodyLimitBytes: e.BODY_LIMIT_BYTES,
      requestTimeoutMs: e.REQUEST_TIMEOUT_MS,
    }),
    rateLimit: Object.freeze({ ttlMs: e.RATE_LIMIT_TTL_MS, max: e.RATE_LIMIT_MAX }),
    database: Object.freeze({ url: e.DATABASE_URL, poolMax: e.DATABASE_POOL_MAX }),
  });
}
