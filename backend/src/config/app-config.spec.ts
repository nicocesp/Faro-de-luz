import { ConfigValidationError, loadConfig } from './app-config.js';

const DATABASE_URL = 'postgresql://faro:clave-secreta-123@localhost:5433/faro_dev';
const base = { ALLOWED_ORIGINS: 'http://localhost:4200', DATABASE_URL };

function issuesOf(env: NodeJS.ProcessEnv): readonly string[] {
  try {
    loadConfig(env);
  } catch (error) {
    if (error instanceof ConfigValidationError) return error.issues;
    throw error;
  }
  throw new Error('Se esperaba ConfigValidationError');
}

describe('loadConfig', () => {
  it('aplica valores por defecto seguros con la configuración mínima', () => {
    const config = loadConfig(base);
    expect(config).toEqual({
      environment: 'development',
      host: '127.0.0.1',
      port: 3000,
      logLevel: 'info',
      allowedOrigins: ['http://localhost:4200'],
      trustProxy: false,
      http: { bodyLimitBytes: 1_048_576, requestTimeoutMs: 30_000 },
      rateLimit: { ttlMs: 60_000, max: 300 },
      database: { url: DATABASE_URL, poolMax: 5 },
      // Ajuste de Fase 03: secciones nuevas de seguridad y correo.
      security: {
        csrfSecret: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) as unknown,
        publicAppUrl: 'http://localhost:4200',
        authRateLimit: { max: 5, windowMs: 900_000, maxEntries: 10_000 },
      },
      mail: {
        transport: 'file',
        directory: '.mail-outbox',
        from: 'Faro de Luz <no-responder@localhost.invalid>',
      },
    });
    expect(Object.isFrozen(config)).toBe(true);
  });

  it('convierte tipos y separa la lista de orígenes', () => {
    const config = loadConfig({
      ...base,
      ALLOWED_ORIGINS: 'http://localhost:4200, http://127.0.0.1:4200',
      PORT: '8080',
      // Ajuste de Fase 03: 'true' ya no se acepta (confiaría en cualquier X-Forwarded-For).
      TRUST_PROXY: '1',
      RATE_LIMIT_MAX: '10',
    });
    expect(config.port).toBe(8080);
    expect(config.trustProxy).toBe(1);
    expect(config.rateLimit.max).toBe(10);
    expect(config.allowedOrigins).toEqual(['http://localhost:4200', 'http://127.0.0.1:4200']);
  });

  it('exige ALLOWED_ORIGINS', () => {
    expect(issuesOf({ DATABASE_URL })).toEqual([expect.stringContaining('ALLOWED_ORIGINS')]);
  });

  it('exige DATABASE_URL', () => {
    expect(issuesOf({ ALLOWED_ORIGINS: 'http://localhost:4200' })).toEqual([
      expect.stringContaining('DATABASE_URL'),
    ]);
  });

  it('acepta postgres:// y postgresql:// y limita el tamaño del pool', () => {
    const url = 'postgres://faro:x@db.internal:5432/faro';
    expect(loadConfig({ ...base, DATABASE_URL: url, DATABASE_POOL_MAX: '3' }).database).toEqual({
      url,
      poolMax: 3,
    });
  });

  it.each([
    ['puerto fuera de rango', { PORT: '70000' }, 'PORT'],
    ['puerto no numérico', { PORT: 'abc' }, 'PORT'],
    ['booleano ambiguo', { TRUST_PROXY: 'yes' }, 'TRUST_PROXY'],
    ['entorno desconocido', { NODE_ENV: 'staging' }, 'NODE_ENV'],
    ['origen con ruta', { ALLOWED_ORIGINS: 'http://localhost:4200/cms' }, 'ALLOWED_ORIGINS'],
    ['origen con barra final', { ALLOWED_ORIGINS: 'http://localhost:4200/' }, 'ALLOWED_ORIGINS'],
    ['URL de base de datos no PostgreSQL', { DATABASE_URL: 'mysql://u:p@h/db' }, 'DATABASE_URL'],
    ['URL de base de datos sin base', { DATABASE_URL: 'postgresql://u:p@h:5432' }, 'DATABASE_URL'],
    ['URL de base de datos mal formada', { DATABASE_URL: 'faro_dev' }, 'DATABASE_URL'],
    ['pool de conexiones excesivo', { DATABASE_POOL_MAX: '50' }, 'DATABASE_POOL_MAX'],
    ['pool de conexiones vacío', { DATABASE_POOL_MAX: '0' }, 'DATABASE_POOL_MAX'],
  ])('rechaza %s', (_case, override, variable) => {
    const issues = issuesOf({ ...base, ...override });
    expect(issues.some((issue) => issue.startsWith(variable))).toBe(true);
  });

  // Ajuste de Fase 03: producción exige además los secretos y el correo real,
  // así que la configuración de producción completa se define aquí una vez.
  const production = {
    ...base,
    NODE_ENV: 'production',
    ALLOWED_ORIGINS: 'https://farodeluz.example',
    PUBLIC_APP_URL: 'https://farodeluz.example',
    CSRF_SECRET: 'x'.repeat(48),
    MAIL_TRANSPORT: 'resend',
    MAIL_FROM: 'Faro de Luz <no-responder@farodeluz.example>',
    RESEND_API_KEY: 're_prueba_no_real_123',
  };

  it('en producción solo admite orígenes https', () => {
    expect(
      issuesOf({
        ...production,
        ALLOWED_ORIGINS: 'http://localhost:4200,https://farodeluz.example',
      }),
    ).toEqual([expect.stringContaining('https')]);
    expect(loadConfig(production).allowedOrigins).toEqual(['https://farodeluz.example']);
  });

  it('en producción exige CSRF_SECRET, PUBLIC_APP_URL https y correo Resend', () => {
    const issues = issuesOf({
      ...base,
      NODE_ENV: 'production',
      ALLOWED_ORIGINS: 'https://farodeluz.example',
    });
    expect(issues).toEqual(
      expect.arrayContaining([
        expect.stringContaining('CSRF_SECRET'),
        expect.stringContaining('PUBLIC_APP_URL'),
        expect.stringContaining('MAIL_TRANSPORT'),
      ]),
    );
    const config = loadConfig(production);
    expect(config.security.csrfSecret).toBe('x'.repeat(48));
    expect(config.mail).toEqual({
      transport: 'resend',
      from: 'Faro de Luz <no-responder@farodeluz.example>',
      resendApiKey: 're_prueba_no_real_123',
      timeoutMs: 10_000,
    });
  });

  it.each([
    ['true (confiaría en cualquier X-Forwarded-For)', 'true'],
    ['saltos fuera de rango', '0'],
    ['lista con valores que no son IP', '10.0.0.1, proxy.local'],
  ])('rechaza TRUST_PROXY %s', (_case, value) => {
    expect(issuesOf({ ...base, TRUST_PROXY: value })).toEqual([
      expect.stringContaining('TRUST_PROXY'),
    ]);
  });

  it('acepta TRUST_PROXY como lista de IP/CIDR de proxies', () => {
    expect(loadConfig({ ...base, TRUST_PROXY: '10.0.0.0/8, 127.0.0.1' }).trustProxy).toEqual([
      '10.0.0.0/8',
      '127.0.0.1',
    ]);
  });

  it.each([
    ['CSRF_SECRET corto', { CSRF_SECRET: 'corto' }, 'CSRF_SECRET'],
    [
      'PUBLIC_APP_URL fuera de ALLOWED_ORIGINS',
      { PUBLIC_APP_URL: 'http://otro.example' },
      'PUBLIC_APP_URL',
    ],
    ['Resend sin clave', { MAIL_TRANSPORT: 'resend', MAIL_FROM: 'a@b.co' }, 'RESEND_API_KEY'],
    [
      'clave de Resend mal formada',
      { MAIL_TRANSPORT: 'resend', MAIL_FROM: 'a@b.co', RESEND_API_KEY: 'sk_x' },
      'RESEND_API_KEY',
    ],
  ])('rechaza %s', (_case, override, variable) => {
    expect(issuesOf({ ...base, ...override }).some((issue) => issue.startsWith(variable))).toBe(
      true,
    );
  });

  it('no revela CSRF_SECRET ni RESEND_API_KEY en los mensajes', () => {
    const issues = issuesOf({
      ...base,
      CSRF_SECRET: 'secreto corto con espacios',
      MAIL_TRANSPORT: 'resend',
      MAIL_FROM: 'a@b.co',
      RESEND_API_KEY: 'clave-real-filtrada',
    });
    expect(issues.join(' ')).not.toMatch(/secreto corto|clave-real-filtrada/);
  });

  it('no incluye los valores recibidos en los mensajes de error', () => {
    const issues = issuesOf({ ALLOWED_ORIGINS: 'valor-secreto-123', DATABASE_URL });
    expect(issues.join(' ')).not.toContain('valor-secreto-123');
  });

  it('no revela la contraseña de una DATABASE_URL inválida', () => {
    const issues = issuesOf({ ...base, DATABASE_URL: 'mysql://faro:clave-secreta-123@h/db' });
    expect(issues).toEqual([expect.stringContaining('DATABASE_URL')]);
    expect(issues.join(' ')).not.toContain('clave-secreta-123');
  });
});
