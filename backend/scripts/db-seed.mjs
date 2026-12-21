// Seed institucional v0.4 (paquete BD v0.3): 3 roles, 27 permisos, 45 asignaciones.
// Ejecuta prisma/seed.sql sin modificarlo. El archivo es transaccional
// (BEGIN/COMMIT) e idempotente (ON CONFLICT DO NOTHING). No crea cuentas.
// Uso: npm run db:seed   (lee DATABASE_URL del entorno o de backend/.env)
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const backendDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const envFile = join(backendDir, '.env');
// Las variables exportadas tienen prioridad sobre las de .env.
if (existsSync(envFile)) process.loadEnvFile(envFile);

if (process.env.NODE_ENV === 'production') {
  console.error(
    'El seed no se ejecuta con NODE_ENV=production: el alta productiva requiere autorización.',
  );
  process.exit(1);
}
const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('Falta DATABASE_URL (copia backend/.env.example como backend/.env).');
  process.exit(1);
}

const seed = readFileSync(join(backendDir, 'prisma', 'seed.sql'), 'utf8');
const client = new pg.Client({ connectionString, application_name: 'faro-de-luz-seed' });
try {
  await client.connect();
  await client.query(seed);
  const { rows } = await client.query(`
    SELECT r.code, count(rp.permission_id)::int AS grants
    FROM roles r LEFT JOIN role_permissions rp ON rp.role_id = r.id
    GROUP BY r.code ORDER BY r.code`);
  const permissions = (await client.query('SELECT count(*)::int AS n FROM permissions')).rows[0].n;
  console.log(`Seed aplicado en "${client.database}": ${permissions} permisos`);
  for (const { code, grants } of rows) console.log(`  ${code}: ${grants} asignaciones`);
} catch (error) {
  // Solo el mensaje de PostgreSQL: nunca la cadena de conexión.
  console.error(`El seed falló: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => undefined);
}
