import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Test } from '@nestjs/testing';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { LightMyRequestResponse } from 'fastify';
import { PrismaClient } from '../../../generated/prisma/client.js';
import { AppModule } from '../../../src/app.module.js';
import {
  type AdapterOptions,
  configureApp,
  createFastifyAdapter,
} from '../../../src/bootstrap/create-app.js';
import { LIMITER_CLOCK } from '../../../src/common/security/attempt-limiter.js';
import { Argon2PasswordHasher } from '../../../src/common/security/password-hasher.js';
import { type AppConfig, loadConfig } from '../../../src/config/app-config.js';
import {
  type MailMessage,
  MailDeliveryError,
  MailSender,
} from '../../../src/infrastructure/mail/mail-sender.js';
import { createPrismaClient } from '../../../src/infrastructure/persistence/prisma-client.factory.js';
import { BACKEND_DIR, testTarget, withPg } from '../test-database.js';

export const ORIGIN = 'http://localhost:4200';
export const target = testTarget();

/** Doble de prueba del proveedor de correo: guarda los mensajes; puede fallar a voluntad. */
export class FakeMailSender extends MailSender {
  readonly sent: MailMessage[] = [];
  failNext = 0;

  send(message: MailMessage): Promise<void> {
    if (this.failNext > 0) {
      this.failNext -= 1;
      return Promise.reject(new MailDeliveryError('fallo simulado'));
    }
    this.sent.push(message);
    return Promise.resolve();
  }

  /** Token del último mensaje enviado a ese destinatario (leído del fragmento #token=). */
  tokenFor(email: string): string {
    const message = [...this.sent].reverse().find((m) => m.to === email);
    const token = message?.text.match(/#token=([A-Za-z0-9_-]+)/)?.[1];
    if (!token) throw new Error(`Sin correo con token para ${email}`);
    return token;
  }
}

export function testConfig(env: Record<string, string> = {}): AppConfig {
  return loadConfig({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    ALLOWED_ORIGINS: ORIGIN,
    DATABASE_URL: target.url,
    DATABASE_POOL_MAX: '5',
    CSRF_SECRET: 'secreto-csrf-de-pruebas-0123456789-abcdefgh',
    RATE_LIMIT_MAX: '10000',
    ...env,
  });
}

export interface TestApp {
  readonly app: NestFastifyApplication;
  readonly prisma: PrismaClient;
  readonly mail: FakeMailSender;
  readonly clock: { now: number };
  close(): Promise<void>;
}

/** Aplicación completa contra PostgreSQL de pruebas, con correo y reloj del limitador controlados. */
export async function createTestApp(
  env: Record<string, string> = {},
  adapter: AdapterOptions = {},
): Promise<TestApp> {
  const config = testConfig(env);
  const mail = new FakeMailSender();
  const clock = { now: Date.now() };
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(config)] })
    .overrideProvider(MailSender)
    .useValue(mail)
    .overrideProvider(LIMITER_CLOCK)
    .useValue(() => clock.now)
    .compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(
    createFastifyAdapter(config, adapter),
    // Igual que en create-app.ts: Nest documenta este parámetro como objeto literal.
    // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment
    {
      bodyParser: false,
      logger: false,
    },
  );
  await configureApp(app);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return { app, prisma: app.get(PrismaClient), mail, clock, close: () => app.close() };
}

/** Aplica el seed versionado (idempotente) para disponer del catálogo de 27 permisos. */
export async function ensureSeed(): Promise<void> {
  const sql = readFileSync(join(BACKEND_DIR, 'prisma', 'seed.sql'), 'utf8');
  await withPg(target, (c) => c.query(sql));
}

/** Vacía usuarios, sesiones, tokens, auditoría y contenidos; conserva el catálogo. */
export async function resetAccessData(): Promise<void> {
  await withPg(target, (c) => c.query('TRUNCATE users, content_items, audit_logs CASCADE'));
}

const hasher = new Argon2PasswordHasher();
const hashCache = new Map<string, Promise<string>>();
export const PASSWORD = 'clave-sintetica-segura-1';

export interface SeedUser {
  email: string;
  role: 'OWNER' | 'ADMIN' | 'EDITOR';
  status?: 'INVITED' | 'ACTIVE' | 'DISABLED';
  password?: string | null;
  overrides?: [string, 'ALLOW' | 'DENY'][];
  displayName?: string;
}

/** Crea un usuario sintético directamente en la base (correos *@example.invalid). */
export async function seedUser(user: SeedUser): Promise<string> {
  const password = user.password === undefined ? PASSWORD : user.password;
  let hash: string | null = null;
  if (password !== null) {
    if (!hashCache.has(password)) hashCache.set(password, hasher.hash(password));
    hash = (await hashCache.get(password)) ?? null;
  }
  return withPg(target, async (c) => {
    const { rows } = await c.query<{ id: string }>(
      `INSERT INTO users (role_id, email, display_name, password_hash, status)
       SELECT id, $1, $2, $3, $4::user_status FROM roles WHERE code = $5::role_code RETURNING id`,
      [
        user.email,
        user.displayName ?? user.email.split('@')[0],
        hash,
        user.status ?? 'ACTIVE',
        user.role,
      ],
    );
    const id = rows[0]?.id ?? '';
    for (const [code, effect] of user.overrides ?? []) {
      await c.query(
        `INSERT INTO user_permission_overrides (user_id, permission_id, effect, assigned_by)
         SELECT $1, id, $3::permission_effect, $1 FROM permissions WHERE code = $2`,
        [id, code, effect],
      );
    }
    return id;
  });
}

export async function count(sql: string, params: unknown[] = []): Promise<number> {
  return withPg(target, async (c) => {
    const { rows } = await c.query<{ n: number }>(`SELECT (${sql})::int AS n`, params);
    return rows[0]?.n ?? -1;
  });
}

/** Instantánea de las tablas de acceso para comprobar que un rechazo no cambia nada. */
export async function accessSnapshot(): Promise<string> {
  return withPg(target, async (c) => {
    const parts: unknown[] = [];
    for (const sql of [
      'SELECT id, role_id, email, display_name, password_hash, status::text, updated_at FROM users ORDER BY id',
      'SELECT user_id, permission_id, effect::text, assigned_by FROM user_permission_overrides ORDER BY 1, 2',
      'SELECT id, revoked_at FROM sessions ORDER BY id',
      'SELECT id, consumed_at, revoked_at FROM access_tokens ORDER BY id',
      'SELECT count(*) FROM audit_logs',
    ]) {
      parts.push((await c.query(sql)).rows);
    }
    return JSON.stringify(parts);
  });
}

export interface Session {
  readonly cookie: string;
  readonly csrf: string;
}

/** Cliente HTTP mínimo sobre app.inject con Origin, cookie y CSRF. */
export class Http {
  constructor(private readonly app: NestFastifyApplication) {}

  async request(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    url: string,
    options: {
      body?: unknown;
      session?: Session | null;
      cookie?: string;
      csrf?: string | null;
      origin?: string | null;
      headers?: Record<string, string>;
    } = {},
  ): Promise<LightMyRequestResponse> {
    const headers: Record<string, string> = { ...options.headers };
    const origin = options.origin === undefined ? ORIGIN : options.origin;
    if (origin !== null) headers['origin'] = origin;
    const cookie = options.cookie ?? options.session?.cookie;
    if (cookie) headers['cookie'] = cookie;
    const csrf = options.csrf === undefined ? options.session?.csrf : options.csrf;
    if (csrf) headers['x-csrf-token'] = csrf;
    if (options.body !== undefined) headers['content-type'] ??= 'application/json';
    return this.app.inject({
      method,
      url: `/api/v1${url}`,
      headers,
      ...(options.body !== undefined
        ? {
            payload: typeof options.body === 'string' ? options.body : JSON.stringify(options.body),
          }
        : {}),
    });
  }

  async login(
    email: string,
    password = PASSWORD,
    headers: Record<string, string> = {},
  ): Promise<Session> {
    const response = await this.request('POST', '/auth/login', {
      body: { email, password },
      headers,
    });
    if (response.statusCode !== 200)
      throw new Error(`login ${email}: ${String(response.statusCode)} ${response.body}`);
    const cookie = cookieFrom(response);
    const csrf = await this.request('GET', '/auth/csrf', { cookie });
    return { cookie, csrf: csrf.json<{ csrfToken: string }>().csrfToken };
  }
}

/** Par nombre=valor de la cookie de sesión emitida en Set-Cookie. */
export function cookieFrom(response: LightMyRequestResponse): string {
  const header = response.headers['set-cookie'];
  const value = Array.isArray(header) ? header[0] : header;
  if (!value) throw new Error('Sin Set-Cookie');
  return value.split(';')[0] ?? '';
}

/** Cliente Prisma independiente (otro pool): simula un segundo proceso. */
export function independentPrisma(): PrismaClient {
  return createPrismaClient({ url: target.url, poolMax: 2 });
}
