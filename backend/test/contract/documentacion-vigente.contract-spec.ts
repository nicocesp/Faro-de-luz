import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { API_PREFIX } from '../../src/bootstrap/api-prefix.js';
import { ErrorCode } from '../../src/common/errors/api-error.js';

/**
 * Coherencia de la documentación vigente (F01-H01) y de la Fase 01 con ella.
 * Lee los originales de docs/vigente sin modificarlos: Adenda de coherencia
 * v0.3, OpenAPI/DOC-15 v0.3 y paquete físico v0.3 (seed v0.4).
 */
const docs = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'docs', 'vigente');
const read = (...parts: string[]): string => readFileSync(join(docs, ...parts), 'utf8');

interface Operation {
  'x-permissions'?: string;
}
interface OpenApi {
  servers: { url: string }[];
  paths: Record<string, Record<string, unknown>>;
  components: { schemas: Record<string, { required?: string[]; properties?: object }> };
}

const openApi = parse(read('05_api', 'Faro_de_Luz_OpenAPI_v0.3.yaml')) as OpenApi;
const seed = read('03_datos', 'paquete-bd-v0.3', 'prisma', 'seed.sql');
const migrationDir = join(docs, '03_datos', 'paquete-bd-v0.3', 'prisma', 'migrations');
const migrationName = readdirSync(migrationDir).find((name) => /^\d+_init$/.test(name)) ?? '';
const migration = read(
  '03_datos',
  'paquete-bd-v0.3',
  'prisma',
  'migrations',
  migrationName,
  'migration.sql',
);
const doc15 = read('05_api', 'Faro_de_Luz_Diseno_API_REST_v0.3.md');

const HTTP_METHODS = new Set(['get', 'put', 'post', 'patch', 'delete', 'head', 'options']);
const operations = Object.values(openApi.paths).flatMap((item) =>
  Object.entries(item)
    .filter(([method]) => HTTP_METHODS.has(method))
    .map(([, operation]) => operation as Operation),
);

/** Códigos del catálogo del seed, con su marca de delegable. */
const permissions = new Map(
  [...seed.matchAll(/\('([a-z]+\.[a-z]+)','[^']*',(true|false)\)/g)].map(([, code, delegable]) => [
    code ?? '',
    delegable === 'true',
  ]),
);

function grantsOf(role: string): string[] {
  const match = new RegExp(`r\\.code='${role}' AND p\\.code IN \\(([^)]*)\\)`).exec(seed);
  return [...(match?.[1] ?? '').matchAll(/'([^']+)'/g)].map(([, code]) => code ?? '');
}

describe('integridad de los originales', () => {
  it('cada archivo coincide con SHA256SUMS.txt del paquete entregado', () => {
    const lines = read('SHA256SUMS.txt').trim().split('\n');
    expect(lines).toHaveLength(18);
    for (const line of lines) {
      const [hash, file] = line.split(/\s+\*?/);
      const actual = createHash('sha256')
        .update(readFileSync(join(docs, file ?? '')))
        .digest('hex');
      expect(actual, file).toBe(hash);
    }
  });

  it('el seed del paquete físico v0.3 es idéntico al de referencia del paquete API v0.3', () => {
    expect(read('05_api', 'paquete-api-v0.3', 'references', 'seed_permisos_v0.4.sql')).toBe(seed);
  });
});

describe('cifras de control (LEEME y Adenda v0.3)', () => {
  it('OpenAPI v0.3: 46 rutas, 52 operaciones y 117 esquemas', () => {
    expect(Object.keys(openApi.paths)).toHaveLength(46);
    expect(operations).toHaveLength(52);
    expect(Object.keys(openApi.components.schemas)).toHaveLength(117);
  });

  it('DDL v0.3: 25 tablas, 148 columnas y 42 CHECK', () => {
    const tables = [...migration.matchAll(/^CREATE TABLE "[a-z_]+" \(\n([\s\S]*?)\n\);/gm)];
    expect(tables).toHaveLength(25);
    const columns = tables.flatMap(([, body]) =>
      (body ?? '').split('\n').filter((l) => /^ {2}"/.test(l)),
    );
    expect(columns).toHaveLength(148);
    expect(migration.match(/CHECK \(/g)).toHaveLength(42);
  });

  it('seed v0.4: 27 permisos y 45 asignaciones (OWNER 27, ADMIN 14, EDITOR 4)', () => {
    expect(permissions.size).toBe(27);
    const owner = grantsOf('OWNER');
    const admin = grantsOf('ADMIN');
    const editor = grantsOf('EDITOR');
    expect([owner.length, admin.length, editor.length]).toEqual([27, 14, 4]);
    expect(owner.length + admin.length + editor.length).toBe(45);
    expect(new Set(owner)).toEqual(new Set(permissions.keys()));
    expect(editor.sort()).toEqual(['events.edit', 'media.use', 'news.edit', 'sermons.edit']);
  });
});

describe('decisiones de la Adenda v0.3', () => {
  it('ADMIN aprueba-publica en noticias, prédicas, eventos y cultos, y en nada más', () => {
    const approvals = grantsOf('ADMIN').filter((code) => code.endsWith('.approve'));
    expect(approvals.sort()).toEqual([
      'events.approve',
      'news.approve',
      'sermons.approve',
      'services.approve',
    ]);
    for (const code of approvals) {
      expect(grantsOf('ADMIN'), code).toContain(code.replace('.approve', '.publish'));
    }
  });

  it('las seis capacidades approve no son delegables (solo OWNER las asigna)', () => {
    const approve = [...permissions].filter(([code]) => code.endsWith('.approve'));
    expect(approve).toHaveLength(6);
    expect(approve.every(([, delegable]) => !delegable)).toBe(true);
  });

  it('claves PAGE: home, church y new en OpenAPI y en el CHECK del DDL; sin contact', () => {
    const ddl = /WHEN 'PAGE' THEN route_key IS NOT NULL AND route_key IN \(([^)]*)\)/.exec(
      migration,
    );
    const ddlKeys = [...(ddl?.[1] ?? '').matchAll(/'([^']+)'/g)].map(([, key]) => key);
    expect(ddlKeys).toEqual(['home', 'church', 'new']);

    interface Parameter {
      name: string;
      schema: { enum?: string[] };
    }
    const pageGet = openApi.paths['/public/pages/{routeKey}']?.['get'] as {
      parameters: Parameter[];
    };
    const parameter = pageGet.parameters.find(({ name }) => name === 'routeKey');
    expect(parameter?.schema.enum).toEqual(['home', 'church', 'new']);
    for (const schema of ['PageItem', 'PagePublic']) {
      const properties = openApi.components.schemas[schema]?.properties as Record<
        string,
        { enum?: string[] }
      >;
      expect(properties['routeKey']?.enum, schema).toEqual(['home', 'church', 'new']);
    }
  });

  it('OpenAPI solo usa permisos del seed, y cada permiso del seed lo usa alguna operación', () => {
    const modules = ['institutional', 'theme', 'news', 'sermons', 'events', 'services'];
    const expressions = operations.map((operation) => operation['x-permissions'] ?? '');
    const used = new Set<string>();
    for (const token of expressions.join(' ').match(/[a-z]+\.[a-z]+/g) ?? []) {
      const [scope, action] = token.split('.');
      const codes =
        scope === 'kind' ? modules.map((module) => `${module}.${action ?? ''}`) : [token];
      for (const code of codes) if (permissions.has(code)) used.add(code);
      if (scope !== 'kind') expect(permissions.has(token), token).toBe(true);
    }
    expect([...permissions.keys()].filter((code) => !used.has(code))).toEqual([]);
  });
});

describe('la Fase 01 respeta el contrato v0.3', () => {
  it('prefijo /api/v1', () => {
    expect(openApi.servers[0]?.url).toBe(`/${API_PREFIX}`);
  });

  it('GET /health devuelve {status:"ok"} con Cache-Control no-store', () => {
    const health = openApi.paths['/health']?.['get'] as {
      'x-permissions': string;
      responses: Record<
        string,
        {
          headers?: Record<string, { schema: { example: string } }>;
          content: Record<string, { schema: { properties: object; required: string[] } }>;
        }
      >;
    };
    expect(health['x-permissions']).toBe('PUBLIC');
    const ok = health.responses['200'];
    expect(ok?.headers?.['Cache-Control']?.schema.example).toBe('no-store');
    expect(ok?.content['application/json']?.schema).toMatchObject({
      properties: { status: { type: 'string', enum: ['ok'] } },
      required: ['status'],
      additionalProperties: false,
    });
  });

  it('el esquema Error coincide con el cuerpo que devuelve el filtro global', () => {
    const error = openApi.components.schemas['Error'];
    expect(error?.required).toEqual(['status', 'code', 'message', 'requestId']);
    expect(Object.keys(error?.properties ?? {}).sort()).toEqual(
      ['code', 'fieldErrors', 'message', 'requestId', 'status'].sort(),
    );
  });

  it('cada código de error que emite el backend está en el catálogo de DOC-15 v0.3 §7', () => {
    for (const code of Object.values(ErrorCode)) expect(doc15, code).toContain(code);
  });
});

describe('Fase 02: los archivos operativos de Prisma son copias exactas del paquete BD v0.3', () => {
  const backend = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const paquete = join(docs, '03_datos', 'paquete-bd-v0.3');

  it.each([
    'prisma/schema.prisma',
    'prisma/seed.sql',
    'prisma/migrations/migration_lock.toml',
    `prisma/migrations/${migrationName}/migration.sql`,
  ])('%s', (file) => {
    const hash = (root: string) =>
      createHash('sha256')
        .update(readFileSync(join(root, file)))
        .digest('hex');
    expect(hash(backend)).toBe(hash(paquete));
  });

  it('backend/prisma/migrations contiene solo la migración inicial', () => {
    const operational = readdirSync(join(backend, 'prisma', 'migrations')).sort();
    expect(operational).toEqual([migrationName, 'migration_lock.toml'].sort());
  });

  it('Prisma CLI y cliente fijados en 7.10.1, la versión validada en el paquete', () => {
    const pkg = JSON.parse(readFileSync(join(backend, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    expect(pkg.devDependencies['prisma']).toBe('7.10.1');
    expect(pkg.dependencies['@prisma/client']).toBe('7.10.1');
    expect(pkg.dependencies['@prisma/adapter-pg']).toBe('7.10.1');
  });
});
