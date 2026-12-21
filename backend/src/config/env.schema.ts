import { z } from 'zod';

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

/** Convierte "true"/"false" (texto de variables de entorno) en booleano estricto. */
const booleanFromString = z.enum(['true', 'false']).transform((value) => value === 'true');

const port = z.coerce.number().int().min(1).max(65535);

/** Origen exacto (esquema + host + puerto), sin ruta, consulta ni barra final. */
const exactOrigin = z.string().refine(
  (value) => {
    try {
      return new URL(value).origin === value;
    } catch {
      return false;
    }
  },
  { error: 'debe ser un origen exacto, por ejemplo https://ejemplo.org' },
);

/**
 * URL de conexión a PostgreSQL (postgresql://usuario:clave@host:puerto/base).
 * El mensaje de error nunca incluye el valor, porque contiene la contraseña.
 */
const postgresUrl = z.string().refine(
  (value) => {
    try {
      const url = new URL(value);
      return (
        (url.protocol === 'postgresql:' || url.protocol === 'postgres:') &&
        url.hostname !== '' &&
        url.pathname.length > 1
      );
    } catch {
      return false;
    }
  },
  { error: 'debe ser una URL postgresql://usuario:clave@host:puerto/base' },
);

/**
 * Esquema de las variables de entorno del backend. Solo contiene variables que
 * se usan realmente; cada fase añade las suyas.
 */
export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().min(1).default('127.0.0.1'),
    PORT: port.default(3000),
    LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
    ALLOWED_ORIGINS: z
      .string()
      .min(1, 'es obligatoria')
      .transform((value) =>
        value
          .split(',')
          .map((origin) => origin.trim())
          .filter((origin) => origin.length > 0),
      )
      .pipe(z.array(exactOrigin).min(1, 'debe contener al menos un origen')),
    TRUST_PROXY: booleanFromString.default(false),
    BODY_LIMIT_BYTES: z.coerce.number().int().min(1024).max(10_485_760).default(1_048_576),
    REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(30_000),
    RATE_LIMIT_TTL_MS: z.coerce.number().int().min(1000).default(60_000),
    RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(300),
    DATABASE_URL: postgresUrl,
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(20).default(5),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production') {
      env.ALLOWED_ORIGINS.forEach((origin, index) => {
        if (!origin.startsWith('https://')) {
          ctx.addIssue({
            code: 'custom',
            path: ['ALLOWED_ORIGINS', index],
            message: 'en producción solo se admiten orígenes https',
          });
        }
      });
    }
  });

export type Env = z.infer<typeof envSchema>;
export type LogLevel = (typeof LOG_LEVELS)[number];
