import { z } from 'zod';

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

/**
 * Proxy de confianza para calcular la IP del cliente (límites de intentos).
 * - "false": no se confía en X-Forwarded-For (conexión directa).
 * - número N (1-10): se confía en los N saltos más cercanos (p. ej. 1 detrás del
 *   proxy de Render); la IP es la que agrega el último proxy, no la que envía el cliente.
 * - lista de IP/CIDR separadas por comas: solo esas direcciones son proxies.
 * Se rechaza "true" porque haría confiar en cualquier X-Forwarded-For del cliente.
 */
const IP_OR_CIDR = /^(?:\d{1,3}(?:\.\d{1,3}){3}|[0-9A-Fa-f:]+)(?:\/\d{1,3})?$/;
const trustProxy = z.string().transform((value, ctx): false | number | string[] => {
  const trimmed = value.trim();
  if (trimmed === 'false') return false;
  if (/^\d+$/.test(trimmed)) {
    const hops = Number(trimmed);
    if (hops >= 1 && hops <= 10) return hops;
  } else {
    const list = trimmed.split(',').map((item) => item.trim());
    if (list.length > 0 && list.every((item) => IP_OR_CIDR.test(item))) return list;
  }
  ctx.addIssue({
    code: 'custom',
    message: 'debe ser false, un número de saltos (1-10) o una lista de IP/CIDR de proxies',
  });
  return z.NEVER;
});

/** Secreto de servidor: al menos 32 caracteres, sin espacios. */
const serverSecret = z
  .string()
  .regex(/^\S{32,512}$/, 'debe tener entre 32 y 512 caracteres sin espacios');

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
    TRUST_PROXY: trustProxy.default(false),
    BODY_LIMIT_BYTES: z.coerce.number().int().min(1024).max(10_485_760).default(1_048_576),
    REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(30_000),
    RATE_LIMIT_TTL_MS: z.coerce.number().int().min(1000).default(60_000),
    RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(300),
    DATABASE_URL: postgresUrl,
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(20).default(5),
    // Fase 03: seguridad de acceso. Obligatorias en producción; en desarrollo y
    // pruebas se generan o derivan valores locales (ver app-config.ts).
    CSRF_SECRET: serverSecret.optional(),
    PUBLIC_APP_URL: exactOrigin.optional(),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(100).default(5),
    AUTH_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(900_000),
    AUTH_RATE_LIMIT_MAX_ENTRIES: z.coerce.number().int().min(100).max(1_000_000).default(10_000),
    MAIL_TRANSPORT: z.enum(['resend', 'file']).optional(),
    MAIL_FROM: z.string().min(3).max(320).optional(),
    MAIL_FILE_DIR: z.string().min(1).default('.mail-outbox'),
    MAIL_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60_000).default(10_000),
    RESEND_API_KEY: z
      .string()
      .regex(/^re_[A-Za-z0-9_-]{8,200}$/, 'debe ser una clave de API de Resend (re_...)')
      .optional(),
  })
  .superRefine((env, ctx) => {
    const publicUrl = env.PUBLIC_APP_URL ?? env.ALLOWED_ORIGINS[0];
    if (publicUrl !== undefined && !env.ALLOWED_ORIGINS.includes(publicUrl)) {
      ctx.addIssue({
        code: 'custom',
        path: ['PUBLIC_APP_URL'],
        message: 'debe ser uno de los orígenes de ALLOWED_ORIGINS',
      });
    }
    if (env.MAIL_TRANSPORT === 'resend') {
      for (const name of ['RESEND_API_KEY', 'MAIL_FROM'] as const) {
        if (env[name] === undefined) {
          ctx.addIssue({ code: 'custom', path: [name], message: 'es obligatoria con Resend' });
        }
      }
    }
    if (env.NODE_ENV === 'production') {
      for (const name of ['CSRF_SECRET', 'PUBLIC_APP_URL'] as const) {
        if (env[name] === undefined) {
          ctx.addIssue({ code: 'custom', path: [name], message: 'es obligatoria en producción' });
        }
      }
      if (env.MAIL_TRANSPORT !== 'resend') {
        ctx.addIssue({
          code: 'custom',
          path: ['MAIL_TRANSPORT'],
          message: 'en producción debe ser resend (el buzón de archivos es solo local)',
        });
      }
      if (env.PUBLIC_APP_URL !== undefined && !env.PUBLIC_APP_URL.startsWith('https://')) {
        ctx.addIssue({ code: 'custom', path: ['PUBLIC_APP_URL'], message: 'debe ser https' });
      }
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
