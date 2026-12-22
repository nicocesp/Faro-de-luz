/**
 * Validación privada: ejecuta las pruebas de integridad originales del paquete
 * de diseño (docs/vigente/, no se publica) sobre PostgreSQL real.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BACKEND_DIR, runNpm, testTarget, withPg } from '../integration/test-database.js';

const target = testTarget();
const original = join(
  BACKEND_DIR,
  '..',
  'docs',
  'vigente',
  '03_datos',
  'paquete-bd-v0.3',
  'tests',
  'integrity.sql',
);

describe('Pruebas de integridad originales (tests/integrity.sql) sobre PostgreSQL real', () => {
  it('24 rechazos esperados, fixtures positivos y ROLLBACK sin dejar datos', async () => {
    const seed = runNpm('db:seed', target.url);
    expect(seed.status, seed.output).toBe(0);
    const sql = readFileSync(original, 'utf8');
    const rejections = sql.match(/pg_temp\.expect_error\(/g)?.length ?? 0;
    // Una aparición es la definición de la función auxiliar.
    expect(rejections - 1).toBe(24);
    await withPg(target, async (c) => {
      await c.query(sql);
      const users = (await c.query('SELECT count(*)::int AS n FROM users')).rows[0] as {
        n: number;
      };
      expect(users.n).toBe(0);
    });
  });
});
