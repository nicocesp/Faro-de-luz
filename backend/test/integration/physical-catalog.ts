/**
 * Lee el catálogo físico original (MER_fisico_catalogo.md) y la migración
 * original para obtener lo que PostgreSQL debe contener. Solo lectura.
 */
export interface ExpectedColumn {
  readonly table: string;
  readonly column: string;
  readonly type: string;
  readonly nullable: boolean;
  readonly default: string | null;
  readonly primaryKey: boolean;
  readonly references: string | null;
}

export interface ExpectedCatalog {
  readonly tables: readonly string[];
  readonly columns: readonly ExpectedColumn[];
  /** "tabla|UQ|col1,col2" o "tabla|IX|col"; el parcial lleva "|parcial". */
  readonly indexes: readonly string[];
  readonly checks: readonly string[];
}

/** Tipo del catálogo → texto de format_type() en PostgreSQL. */
export function pgTypeName(type: string): string {
  const varchar = /^varchar\((\d+)\)$/.exec(type);
  if (varchar?.[1]) return `character varying(${varchar[1]})`;
  const timestamptz = /^timestamptz\((\d)\)$/.exec(type);
  if (timestamptz?.[1]) return `timestamp(${timestamptz[1]}) with time zone`;
  const time = /^time\((\d)\)$/.exec(type);
  if (time?.[1]) return `time(${time[1]}) without time zone`;
  return type;
}

export function parseCatalog(markdown: string): ExpectedCatalog {
  const tables: string[] = [];
  const columns: ExpectedColumn[] = [];
  const indexes: string[] = [];
  const checks: string[] = [];
  let table = '';
  for (const line of markdown.split('\n')) {
    const heading = /^## `([a-z_]+)`/.exec(line);
    if (heading?.[1]) {
      table = heading[1];
      tables.push(table);
      continue;
    }
    if (!table) continue;
    if (line.startsWith('| ') && !line.startsWith('| Columna') && !line.startsWith('|---')) {
      const [column = '', type = '', nullable = '', initial = '', key = ''] = line
        .split('|')
        .slice(1, -1)
        .map((cell) => cell.trim());
      const fk = /FK ([a-z_]+\.[a-z_]+)/.exec(key);
      columns.push({
        table,
        column,
        type: pgTypeName(type),
        nullable: nullable === 'Sí',
        default: initial === '-' ? null : initial,
        primaryKey: key.split(',').some((part) => part.trim() === 'PK'),
        references: fk?.[1] ?? null,
      });
    } else if (line.startsWith('**Índices:**')) {
      for (const match of line.matchAll(/(UQ|IX)\(([a-z_,]+)\)/g)) {
        indexes.push(`${table}|${match[1] ?? ''}|${match[2] ?? ''}`);
      }
    } else if (line.startsWith('Índice único parcial:')) {
      const cols = /\(([a-z_,]+)\)/.exec(line)?.[1] ?? '';
      indexes.push(`${table}|UQ|${cols}|parcial`);
    } else if (line.startsWith('**CHECK:**')) {
      const names = line.replace('**CHECK:**', '').trim();
      if (names !== '-')
        for (const name of names.split(';')) checks.push(`${table}|${name.trim()}`);
    }
  }
  return { tables, columns, indexes, checks };
}

export interface ExpectedForeignKey {
  readonly name: string;
  readonly table: string;
  readonly column: string;
  readonly references: string;
  readonly onDelete: string;
  readonly onUpdate: string;
}

export function parseMigrationForeignKeys(sql: string): ExpectedForeignKey[] {
  const pattern =
    /ALTER TABLE "([a-z_]+)" ADD CONSTRAINT "([a-z_]+)" FOREIGN KEY \("([a-z_]+)"\) REFERENCES "([a-z_]+)"\("([a-z_]+)"\) ON DELETE ([A-Z ]+?) ON UPDATE ([A-Z ]+?);/g;
  return [...sql.matchAll(pattern)].map((m) => ({
    table: m[1] ?? '',
    name: m[2] ?? '',
    column: m[3] ?? '',
    references: `${m[4] ?? ''}.${m[5] ?? ''}`,
    onDelete: m[6] ?? '',
    onUpdate: m[7] ?? '',
  }));
}

export function parseMigrationIndexNames(sql: string): string[] {
  return [...sql.matchAll(/CREATE (?:UNIQUE )?INDEX "([a-z0-9_]+)"/g)].map((m) => m[1] ?? '');
}

export function parseMigrationCheckNames(sql: string): string[] {
  return [...sql.matchAll(/CONSTRAINT "([a-z0-9_]+)" CHECK/g)].map((m) => m[1] ?? '');
}

export function parseMigrationEnums(sql: string): Record<string, string[]> {
  const enums: Record<string, string[]> = {};
  for (const m of sql.matchAll(/CREATE TYPE "([a-z_]+)" AS ENUM \(([^)]*)\);/g)) {
    enums[m[1] ?? ''] = [...(m[2] ?? '').matchAll(/'([A-Z_]+)'/g)].map((v) => v[1] ?? '');
  }
  return enums;
}
