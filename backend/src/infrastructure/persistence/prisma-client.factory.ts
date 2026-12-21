import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../../generated/prisma/client.js';
import type { DatabaseConfig } from '../../config/app-config.js';

/** Nombre visible en pg_stat_activity para identificar las conexiones del backend. */
export const DATABASE_APPLICATION_NAME = 'faro-de-luz-backend';

/**
 * Construye el cliente Prisma con el adaptador oficial de PostgreSQL (Prisma 7
 * usa node-postgres mediante driver adapter). El pool es pequeño y acotado; la
 * conexión se abre de forma diferida en la primera consulta, así que crear el
 * cliente no toca la red.
 */
export function createPrismaClient(database: DatabaseConfig): PrismaClient {
  const adapter = new PrismaPg({
    connectionString: database.url,
    max: database.poolMax,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    application_name: DATABASE_APPLICATION_NAME,
  });
  return new PrismaClient({ adapter });
}
