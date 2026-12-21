import { prepareTestDatabase } from './test-database.js';

/**
 * Deja vacía la base de pruebas aprovisionada y aplica la migración inicial con
 * `prisma migrate deploy`. Todas las salvaguardas están en prepareTestDatabase.
 */
export default async function setup(): Promise<void> {
  await prepareTestDatabase(process.env);
}
