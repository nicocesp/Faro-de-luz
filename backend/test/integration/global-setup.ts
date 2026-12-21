import pg from 'pg';
import { runNpm, testDatabaseUrl, withPg } from './test-database.js';

/**
 * Prepara la base de pruebas: la crea si no existe, la deja vacía y aplica la
 * migración inicial con `prisma migrate deploy` (el mismo comando que en
 * desarrollo). Solo actúa si TEST_DATABASE_URL supera las salvaguardas.
 */
export default async function setup(): Promise<void> {
  const url = testDatabaseUrl();
  const target = new URL(url);
  const name = decodeURIComponent(target.pathname.slice(1));

  const maintenance = new URL(url);
  maintenance.pathname = '/postgres';
  await withPg(maintenance.toString(), async (client) => {
    const exists = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
    if (exists.rowCount === 0) {
      await client.query(`CREATE DATABASE ${pg.escapeIdentifier(name)}`);
    }
  });

  await withPg(url, async (client) => {
    await client.query('DROP SCHEMA IF EXISTS public CASCADE');
    await client.query('CREATE SCHEMA public');
    const tables = await client.query(
      "SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public'",
    );
    if ((tables.rows[0] as { n: number }).n !== 0)
      throw new Error('La base de pruebas no quedó vacía');
  });

  const migrate = runNpm('db:migrate', url);
  if (migrate.status !== 0 || !migrate.output.includes('20261217000100_init')) {
    throw new Error(`prisma migrate deploy falló en la base de pruebas:\n${migrate.output}`);
  }
}
