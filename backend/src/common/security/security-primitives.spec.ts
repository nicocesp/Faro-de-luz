import { type ApiException } from '../errors/api-error.js';
import { loadConfig } from '../../config/app-config.js';
import { AttemptLimiter, RateLimitedException } from './attempt-limiter.js';
import { isValidNormalizedEmail, normalizeEmail } from './email.js';
import { ARGON2ID_OPTIONS, Argon2PasswordHasher } from './password-hasher.js';
import { isAcceptableNewPassword, passwordLength } from './password-policy.js';
import { generateSecretToken, safeEqual, sha256Hex } from './secret-token.js';

describe('Argon2PasswordHasher', () => {
  const hasher = new Argon2PasswordHasher();

  it('produce Argon2id con los parámetros documentados y una sal distinta por hash', async () => {
    const first = await hasher.hash('una contraseña larga');
    const second = await hasher.hash('una contraseña larga');
    expect(first).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(first).not.toBe(second);
    expect(ARGON2ID_OPTIONS).toMatchObject({ memoryCost: 19_456, timeCost: 2, parallelism: 1 });
  });

  it('verifica la contraseña correcta y rechaza otra, sin recortar espacios', async () => {
    const stored = await hasher.hash('  espacios incluidos  ');
    await expect(hasher.verify(stored, '  espacios incluidos  ')).resolves.toBe(true);
    await expect(hasher.verify(stored, 'espacios incluidos')).resolves.toBe(false);
    await expect(hasher.verify(stored, '  Espacios incluidos  ')).resolves.toBe(false);
  });

  it.each([
    ['vacío', ''],
    ['SHA-256 en hexadecimal', sha256Hex('x')],
    ['Argon2i (otra variante)', '$argon2i$v=19$m=19456,t=2,p=1$c2FsdHNhbHQ$aGFzaGhhc2hoYXNo'],
    ['Argon2id dañado', '$argon2id$v=19$m=19456,t=2,p=1$###$###'],
  ])('trata un hash %s como no coincidente sin lanzar', async (_case, stored) => {
    await expect(hasher.verify(stored, 'cualquier-cosa')).resolves.toBe(false);
  });

  it('pide rehash si los parámetros guardados son más débiles', async () => {
    const strong = await hasher.hash('contraseña de prueba');
    expect(hasher.needsRehash(strong)).toBe(false);
    const weak = strong.replace('m=19456,t=2', 'm=4096,t=1');
    expect(hasher.needsRehash(weak)).toBe(true);
    expect(hasher.needsRehash('no-es-un-hash')).toBe(true);
  });

  it('la verificación de relleno nunca falla ni revela nada', async () => {
    await expect(hasher.verifyDummy('lo que sea')).resolves.toBeUndefined();
  });
});

describe('política de contraseñas y correo', () => {
  it('cuenta caracteres Unicode, no unidades UTF-16', () => {
    expect(passwordLength('🔒'.repeat(12))).toBe(12);
    expect(isAcceptableNewPassword('🔒'.repeat(12))).toBe(true);
    expect(isAcceptableNewPassword('a'.repeat(11))).toBe(false);
    expect(isAcceptableNewPassword('a'.repeat(128))).toBe(true);
    expect(isAcceptableNewPassword('a'.repeat(129))).toBe(false);
  });

  it('normaliza correos con trim y minúsculas y solo admite ASCII', () => {
    expect(normalizeEmail('  Pastor@Example.Invalid ')).toBe('pastor@example.invalid');
    expect(isValidNormalizedEmail('pastor@example.invalid')).toBe(true);
    expect(isValidNormalizedEmail('pástor@example.invalid')).toBe(false);
    expect(isValidNormalizedEmail('sin-arroba')).toBe(false);
    expect(isValidNormalizedEmail(`${'a'.repeat(250)}@x.co`)).toBe(false);
  });
});

describe('tokens secretos', () => {
  it('genera 256 bits aleatorios en base64url y guarda solo SHA-256 hexadecimal', () => {
    const tokens = new Set(Array.from({ length: 50 }, () => generateSecretToken()));
    expect(tokens.size).toBe(50);
    for (const token of tokens) expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('compara en tiempo constante', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});

describe('AttemptLimiter', () => {
  const config = (max = 5, maxEntries = 100) =>
    loadConfig({
      ALLOWED_ORIGINS: 'http://localhost:4200',
      DATABASE_URL: 'postgresql://faro:x@127.0.0.1:1/x',
      AUTH_RATE_LIMIT_MAX: String(max),
      AUTH_RATE_LIMIT_WINDOW_MS: '900000',
      AUTH_RATE_LIMIT_MAX_ENTRIES: String(maxEntries),
    });
  let now = 0;
  const clock = () => now;
  beforeEach(() => {
    now = 1_000_000;
  });

  function retryAfterOf(action: () => void): number {
    try {
      action();
    } catch (error) {
      expect(error).toBeInstanceOf(RateLimitedException);
      expect((error as ApiException).getStatus()).toBe(429);
      return (error as RateLimitedException).retryAfterSeconds;
    }
    throw new Error('Se esperaba 429');
  }

  it('admite 5 intentos por ventana y responde 429 con Retry-After en segundos', () => {
    const limiter = new AttemptLimiter(config(), clock);
    for (let i = 0; i < 5; i += 1) limiter.consume(['login:ip:1.1.1.1']);
    now += 60_000;
    expect(
      retryAfterOf(() => {
        limiter.consume(['login:ip:1.1.1.1']);
      }),
    ).toBe(840);
  });

  it('mantiene buckets independientes por IP y por cuenta', () => {
    const limiter = new AttemptLimiter(config(), clock);
    for (let i = 0; i < 5; i += 1)
      limiter.consume([`login:ip:10.0.0.${String(i)}`, 'login:account:a@x.co']);
    // Otra IP contra la misma cuenta: bloqueada por la cuenta.
    expect(
      retryAfterOf(() => {
        limiter.consume(['login:ip:10.0.0.99', 'login:account:a@x.co']);
      }),
    ).toBeGreaterThan(0);
    // La misma IP contra otra cuenta: permitida (la IP 10.0.0.1 lleva 1 intento).
    expect(() => {
      limiter.consume(['login:ip:10.0.0.1', 'login:account:b@x.co']);
    }).not.toThrow();
  });

  it('libera el límite al vencer la ventana', () => {
    const limiter = new AttemptLimiter(config(), clock);
    for (let i = 0; i < 5; i += 1) limiter.consume(['k']);
    expect(() => {
      limiter.consume(['k']);
    }).toThrow(RateLimitedException);
    now += 900_000;
    expect(() => {
      limiter.consume(['k']);
    }).not.toThrow();
  });

  it('acota la memoria: purga vencidas y, si no basta, la más antigua', () => {
    const limiter = new AttemptLimiter(config(5, 100), clock);
    for (let i = 0; i < 250; i += 1) limiter.consume([`k${String(i)}`]);
    expect(limiter.size).toBeLessThanOrEqual(100);
    now += 900_001;
    limiter.consume(['nueva']);
    expect(limiter.size).toBe(1);
  });

  it('reset olvida una clave', () => {
    const limiter = new AttemptLimiter(config(1), clock);
    limiter.consume(['k']);
    limiter.reset('k');
    expect(() => {
      limiter.consume(['k']);
    }).not.toThrow();
  });
});
