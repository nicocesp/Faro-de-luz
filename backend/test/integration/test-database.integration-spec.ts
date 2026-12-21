import {
  assertSafeTestDatabase,
  testDatabaseUrl,
  UnsafeTestDatabaseError,
  withPg,
} from './test-database.js';

const DEV = 'postgresql://faro:clave-9x@localhost:5433/faro_dev';

describe('Aislamiento entre la base de desarrollo y la de pruebas', () => {
  it.each([
    ['sin TEST_DATABASE_URL', {}],
    [
      'nombre sin sufijo _test',
      { TEST_DATABASE_URL: 'postgresql://faro:clave-9x@localhost:5433/faro_dev' },
    ],
    [
      'servidor remoto',
      { TEST_DATABASE_URL: 'postgresql://faro:clave-9x@db.render.com:5432/faro_test' },
    ],
    ['protocolo distinto', { TEST_DATABASE_URL: 'mysql://faro:clave-9x@localhost/faro_test' }],
    ['URL mal formada', { TEST_DATABASE_URL: 'faro_test' }],
    [
      'misma base que DATABASE_URL',
      {
        DATABASE_URL: 'postgresql://faro:clave-9x@localhost:5433/faro_test',
        TEST_DATABASE_URL: 'postgresql://faro:clave-9x@localhost:5433/faro_test',
      },
    ],
    [
      'NODE_ENV=production',
      {
        NODE_ENV: 'production',
        TEST_DATABASE_URL: 'postgresql://faro:clave-9x@localhost:5433/faro_test',
      },
    ],
  ])('rechaza %s sin mostrar la contraseña', (_case, env) => {
    let error: unknown;
    try {
      assertSafeTestDatabase({ DATABASE_URL: DEV, ...env });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(UnsafeTestDatabaseError);
    expect(String(error)).not.toContain('clave-9x');
  });

  it('acepta una base local *_test distinta de la de desarrollo', () => {
    const test = 'postgresql://faro:clave-9x@127.0.0.1:5433/faro_test';
    expect(assertSafeTestDatabase({ DATABASE_URL: DEV, TEST_DATABASE_URL: test })).toBe(test);
  });

  it('las pruebas se ejecutan conectadas a la base *_test, nunca a la de desarrollo', async () => {
    const name = await withPg(testDatabaseUrl(), async (c) => {
      const result = await c.query('SELECT current_database() AS name');
      return (result.rows[0] as { name: string }).name;
    });
    expect(name).toMatch(/_test$/);
    const dev = process.env['DATABASE_URL'];
    if (dev) expect(name).not.toBe(decodeURIComponent(new URL(dev).pathname.slice(1)));
  });
});
