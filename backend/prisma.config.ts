import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

// Igual que `npm start`: lee backend/.env si existe; las variables ya
// exportadas por el sistema o el hosting tienen prioridad.
if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'node scripts/db-seed.mjs',
  },
  // process.env (no env()) para que `prisma generate` funcione sin base de
  // datos, por ejemplo en CI. migrate/db seed fallan si falta DATABASE_URL.
  datasource: { url: process.env['DATABASE_URL'] },
});
