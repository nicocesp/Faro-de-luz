import type pg from 'pg';
import {
  parseCatalog,
  parseMigrationCheckNames,
  parseMigrationEnums,
  parseMigrationForeignKeys,
  parseMigrationIndexNames,
} from './physical-catalog.js';
import { readPaqueteBd, runNpm, testTarget, withPg } from './test-database.js';

const target = testTarget();
const url = target.url;
const catalog = parseCatalog(readPaqueteBd('MER_fisico_catalogo.md'));
const migrationSql = readPaqueteBd('prisma', 'migrations', '20261217000100_init', 'migration.sql');
const stats = JSON.parse(readPaqueteBd('stats.json')) as Record<string, number>;

// Objetos del modelo: esquema public sin la tabla técnica de Prisma.
const MODEL_TABLES = `
  SELECT c.oid, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> '_prisma_migrations'`;

async function rows<T>(client: pg.Client, sql: string): Promise<T[]> {
  return (await client.query(sql)).rows as T[];
}

const count = (client: pg.Client, sql: string) =>
  rows<{ n: number }>(client, `SELECT count(*)::int AS n FROM (${sql}) q`).then((r) => r[0]?.n);

describe('Migración inicial sobre PostgreSQL real (base de pruebas vacía)', () => {
  it('se aplicó una sola vez, completa y sin reversión', async () => {
    const history = await withPg(target, (c) =>
      rows<{ migration_name: string; finished: boolean; rolled_back: boolean; steps: number }>(
        c,
        `SELECT migration_name, finished_at IS NOT NULL AS finished,
                rolled_back_at IS NOT NULL AS rolled_back, applied_steps_count AS steps
         FROM _prisma_migrations`,
      ),
    );
    expect(history).toEqual([
      { migration_name: '20261217000100_init', finished: true, rolled_back: false, steps: 1 },
    ]);
  });

  it('prisma migrate status: la base está al día', () => {
    const status = runNpm('db:status', url);
    expect(status.status, status.output).toBe(0);
    expect(status.output).toContain('Database schema is up to date');
  });

  it('prisma migrate diff: sin diferencias entre schema.prisma y la base física', () => {
    const drift = runNpm('db:drift', url);
    expect(drift.status, drift.output).toBe(0);
    expect(drift.output).toContain('No difference detected');
  });

  it('una segunda ejecución de migrate deploy no aplica nada', () => {
    const again = runNpm('db:migrate', url);
    expect(again.status, again.output).toBe(0);
    expect(again.output).toContain('No pending migrations to apply');
  });

  it('cifras institucionales: 25 tablas, 148 columnas, 32 FK, 11 ENUM, 42 CHECK, 13 UQ, 25 IX', async () => {
    const actual = await withPg(target, async (c) => ({
      tables: await count(c, MODEL_TABLES),
      columns: await count(
        c,
        `SELECT 1 FROM pg_attribute a JOIN (${MODEL_TABLES}) t ON t.oid = a.attrelid
         WHERE a.attnum > 0 AND NOT a.attisdropped`,
      ),
      foreign_keys: await count(
        c,
        `SELECT 1 FROM pg_constraint k JOIN (${MODEL_TABLES}) t ON t.oid = k.conrelid WHERE k.contype = 'f'`,
      ),
      enums: await count(
        c,
        `SELECT 1 FROM pg_type ty JOIN pg_namespace n ON n.oid = ty.typnamespace
         WHERE n.nspname = 'public' AND ty.typtype = 'e'`,
      ),
      checks: await count(
        c,
        `SELECT 1 FROM pg_constraint k JOIN (${MODEL_TABLES}) t ON t.oid = k.conrelid WHERE k.contype = 'c'`,
      ),
      unique_indexes: await count(
        c,
        `SELECT 1 FROM pg_index i JOIN (${MODEL_TABLES}) t ON t.oid = i.indrelid
         WHERE i.indisunique AND NOT i.indisprimary`,
      ),
      other_indexes: await count(
        c,
        `SELECT 1 FROM pg_index i JOIN (${MODEL_TABLES}) t ON t.oid = i.indrelid WHERE NOT i.indisunique`,
      ),
      primary_keys: await count(
        c,
        `SELECT 1 FROM pg_index i JOIN (${MODEL_TABLES}) t ON t.oid = i.indrelid WHERE i.indisprimary`,
      ),
    }));
    expect(actual).toEqual({
      tables: stats['tables'],
      columns: stats['columns'],
      foreign_keys: stats['foreign_keys'],
      enums: stats['enums'],
      checks: stats['checks'],
      unique_indexes: stats['unique_indexes'],
      other_indexes: stats['other_indexes'],
      primary_keys: 25,
    });
    expect(actual).toMatchObject({ tables: 25, columns: 148, foreign_keys: 32, checks: 42 });
  });

  it('tablas y columnas coinciden con el catálogo físico (tipo, nulabilidad, default, PK, FK)', async () => {
    const actual = await withPg(target, (c) =>
      rows<{
        table: string;
        column: string;
        type: string;
        nullable: boolean;
        default: string | null;
        primary_key: boolean;
        references: string | null;
      }>(
        c,
        `SELECT t.relname AS table, a.attname AS column,
                format_type(a.atttypid, a.atttypmod) AS type, NOT a.attnotnull AS nullable,
                regexp_replace(pg_get_expr(d.adbin, d.adrelid), '::[a-z_ ]+$', '') AS default,
                EXISTS (SELECT 1 FROM pg_constraint p WHERE p.conrelid = t.oid AND p.contype = 'p'
                        AND a.attnum = ANY (p.conkey)) AS primary_key,
                (SELECT rt.relname || '.' || ra.attname FROM pg_constraint f
                   JOIN pg_class rt ON rt.oid = f.confrelid
                   JOIN pg_attribute ra ON ra.attrelid = f.confrelid AND ra.attnum = f.confkey[1]
                 WHERE f.conrelid = t.oid AND f.contype = 'f' AND f.conkey = ARRAY[a.attnum]) AS references
         FROM pg_attribute a JOIN (${MODEL_TABLES}) t ON t.oid = a.attrelid
         LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
         WHERE a.attnum > 0 AND NOT a.attisdropped`,
      ),
    );
    const byKey = (r: { table: string; column: string }) => `${r.table}.${r.column}`;
    const normalized = actual
      .map((r) => ({
        table: r.table,
        column: r.column,
        type: r.type,
        nullable: r.nullable,
        default: r.default,
        primaryKey: r.primary_key,
        references: r.references,
      }))
      .sort((a, b) => byKey(a).localeCompare(byKey(b)));
    const expected = [...catalog.columns].sort((a, b) => byKey(a).localeCompare(byKey(b)));
    expect(catalog.tables).toHaveLength(25);
    expect(expected).toHaveLength(148);
    expect(normalized).toEqual(expected);
  });

  it('índices únicos, parciales y adicionales coinciden con el catálogo y la migración', async () => {
    const actual = await withPg(target, (c) =>
      rows<{ name: string; descriptor: string }>(
        c,
        `SELECT ic.relname AS name,
                t.relname || '|' || CASE WHEN i.indisunique THEN 'UQ' ELSE 'IX' END || '|' ||
                (SELECT string_agg(a.attname, ',' ORDER BY k.ord) FROM unnest(i.indkey) WITH ORDINALITY k(attnum, ord)
                   JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum) ||
                CASE WHEN i.indpred IS NOT NULL THEN '|parcial' ELSE '' END AS descriptor
         FROM pg_index i JOIN (${MODEL_TABLES}) t ON t.oid = i.indrelid
         JOIN pg_class ic ON ic.oid = i.indexrelid
         WHERE NOT i.indisprimary`,
      ),
    );
    expect(actual.map((r) => r.descriptor).sort()).toEqual([...catalog.indexes].sort());
    expect(actual.map((r) => r.name).sort()).toEqual(parseMigrationIndexNames(migrationSql).sort());
    const partial = await withPg(target, (c) =>
      rows<{ def: string }>(
        c,
        `SELECT pg_get_indexdef(i.indexrelid) AS def FROM pg_index i WHERE i.indpred IS NOT NULL
         AND i.indrelid = 'public.access_tokens'::regclass`,
      ),
    );
    expect(partial).toHaveLength(1);
    expect(partial[0]?.def).toMatch(/WHERE \(\(consumed_at IS NULL\) AND \(revoked_at IS NULL\)\)/);
  });

  it('las 42 restricciones CHECK de la migración existen en su tabla', async () => {
    const actual = await withPg(target, (c) =>
      rows<{ entry: string }>(
        c,
        `SELECT t.relname || '|' || k.conname AS entry FROM pg_constraint k
         JOIN (${MODEL_TABLES}) t ON t.oid = k.conrelid WHERE k.contype = 'c'`,
      ),
    );
    const entries = actual.map((r) => r.entry).sort();
    expect(entries).toEqual([...catalog.checks].sort());
    expect(entries.map((e) => e.split('|')[1]).sort()).toEqual(
      parseMigrationCheckNames(migrationSql).sort(),
    );
    expect(entries).toHaveLength(42);
  });

  it('las 32 claves foráneas conservan columnas y acciones referenciales (12 CASCADE, 20 RESTRICT)', async () => {
    const actual = await withPg(target, (c) =>
      rows<{
        name: string;
        table: string;
        column: string;
        references: string;
        on_delete: string;
        on_update: string;
      }>(
        c,
        `SELECT k.conname AS name, t.relname AS table, a.attname AS column,
                rt.relname || '.' || ra.attname AS references,
                CASE k.confdeltype WHEN 'c' THEN 'CASCADE' WHEN 'r' THEN 'RESTRICT' WHEN 'a' THEN 'NO ACTION'
                  WHEN 'n' THEN 'SET NULL' WHEN 'd' THEN 'SET DEFAULT' END AS on_delete,
                CASE k.confupdtype WHEN 'c' THEN 'CASCADE' WHEN 'r' THEN 'RESTRICT' WHEN 'a' THEN 'NO ACTION'
                  WHEN 'n' THEN 'SET NULL' WHEN 'd' THEN 'SET DEFAULT' END AS on_update
         FROM pg_constraint k JOIN (${MODEL_TABLES}) t ON t.oid = k.conrelid
         JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
         JOIN pg_class rt ON rt.oid = k.confrelid
         JOIN pg_attribute ra ON ra.attrelid = k.confrelid AND ra.attnum = k.confkey[1]
         WHERE k.contype = 'f'`,
      ),
    );
    const normalized = actual
      .map((r) => ({
        name: r.name,
        table: r.table,
        column: r.column,
        references: r.references,
        onDelete: r.on_delete,
        onUpdate: r.on_update,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const expected = parseMigrationForeignKeys(migrationSql).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    expect(expected).toHaveLength(32);
    expect(normalized).toEqual(expected);
    expect(normalized.filter((fk) => fk.onDelete === 'CASCADE')).toHaveLength(12);
  });

  it('los 11 ENUM tienen los valores y el orden de la migración', async () => {
    const actual = await withPg(target, (c) =>
      rows<{ name: string; labels: string[] }>(
        c,
        `SELECT t.typname::text AS name, array_agg(e.enumlabel::text ORDER BY e.enumsortorder) AS labels
         FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid
         JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' GROUP BY t.typname`,
      ),
    );
    expect(Object.fromEntries(actual.map((r) => [r.name, r.labels]))).toEqual(
      parseMigrationEnums(migrationSql),
    );
  });

  it('no hay triggers, funciones, vistas ni tablas fuera del modelo', async () => {
    const extra = await withPg(target, async (c) => ({
      triggers: await count(
        c,
        `SELECT 1 FROM pg_trigger tg JOIN (${MODEL_TABLES}) t ON t.oid = tg.tgrelid WHERE NOT tg.tgisinternal`,
      ),
      functions: await count(
        c,
        `SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public'`,
      ),
      views: await count(c, `SELECT 1 FROM pg_views WHERE schemaname = 'public'`),
      tenant_columns: await count(
        c,
        `SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'tenant_id'`,
      ),
    }));
    expect(extra).toEqual({ triggers: 0, functions: 0, views: 0, tenant_columns: 0 });
  });
});
