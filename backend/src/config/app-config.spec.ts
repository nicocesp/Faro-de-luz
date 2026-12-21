import { ConfigValidationError, loadConfig } from './app-config.js';

const base = { ALLOWED_ORIGINS: 'http://localhost:4200' };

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
    });
    expect(Object.isFrozen(config)).toBe(true);
  });

  it('convierte tipos y separa la lista de orígenes', () => {
    const config = loadConfig({
      ALLOWED_ORIGINS: 'http://localhost:4200, http://127.0.0.1:4200',
      PORT: '8080',
      TRUST_PROXY: 'true',
      RATE_LIMIT_MAX: '10',
    });
    expect(config.port).toBe(8080);
    expect(config.trustProxy).toBe(true);
    expect(config.rateLimit.max).toBe(10);
    expect(config.allowedOrigins).toEqual(['http://localhost:4200', 'http://127.0.0.1:4200']);
  });

  it('exige ALLOWED_ORIGINS', () => {
    expect(issuesOf({})).toEqual([expect.stringContaining('ALLOWED_ORIGINS')]);
  });

  it.each([
    ['puerto fuera de rango', { PORT: '70000' }, 'PORT'],
    ['puerto no numérico', { PORT: 'abc' }, 'PORT'],
    ['booleano ambiguo', { TRUST_PROXY: 'yes' }, 'TRUST_PROXY'],
    ['entorno desconocido', { NODE_ENV: 'staging' }, 'NODE_ENV'],
    ['origen con ruta', { ALLOWED_ORIGINS: 'http://localhost:4200/cms' }, 'ALLOWED_ORIGINS'],
    ['origen con barra final', { ALLOWED_ORIGINS: 'http://localhost:4200/' }, 'ALLOWED_ORIGINS'],
  ])('rechaza %s', (_case, override, variable) => {
    const issues = issuesOf({ ...base, ...override });
    expect(issues.some((issue) => issue.startsWith(variable))).toBe(true);
  });

  it('en producción solo admite orígenes https', () => {
    expect(issuesOf({ NODE_ENV: 'production', ...base })).toEqual([
      expect.stringContaining('https'),
    ]);
    expect(
      loadConfig({ NODE_ENV: 'production', ALLOWED_ORIGINS: 'https://farodeluz.example' })
        .allowedOrigins,
    ).toEqual(['https://farodeluz.example']);
  });

  it('no incluye los valores recibidos en los mensajes de error', () => {
    const issues = issuesOf({ ALLOWED_ORIGINS: 'valor-secreto-123' });
    expect(issues.join(' ')).not.toContain('valor-secreto-123');
  });
});
