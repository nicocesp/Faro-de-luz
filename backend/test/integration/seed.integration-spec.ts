import { parse } from 'yaml';
import { readVigente, runNpm, testTarget, withPg } from './test-database.js';

const target = testTarget();
const url = target.url;

const ADMIN = [
  'events.approve',
  'events.edit',
  'events.publish',
  'media.use',
  'news.approve',
  'news.edit',
  'news.publish',
  'sermons.approve',
  'sermons.edit',
  'sermons.publish',
  'services.approve',
  'services.edit',
  'services.publish',
  'users.manage',
];
const EDITOR = ['events.edit', 'media.use', 'news.edit', 'sermons.edit'];

interface Snapshot {
  roles: { code: string; name: string }[];
  permissions: { code: string; delegable: boolean }[];
  grants: Record<string, string[]>;
  totalGrants: number;
  users: number;
  tokens: number;
  sessions: number;
  channels: number;
  contents: number;
}

function snapshot(): Promise<Snapshot> {
  return withPg(target, async (c) => {
    const roles = (await c.query('SELECT code::text, name FROM roles ORDER BY code'))
      .rows as Snapshot['roles'];
    const permissions = (await c.query('SELECT code, delegable FROM permissions ORDER BY code'))
      .rows as Snapshot['permissions'];
    const grantRows = (
      await c.query(`SELECT r.code::text AS role, array_agg(p.code ORDER BY p.code) AS codes
                     FROM role_permissions rp JOIN roles r ON r.id = rp.role_id
                     JOIN permissions p ON p.id = rp.permission_id GROUP BY r.code`)
    ).rows as { role: string; codes: string[] }[];
    const n = async (table: string) =>
      ((await c.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0] as { n: number }).n;
    return {
      roles,
      permissions,
      grants: Object.fromEntries(grantRows.map((r) => [r.role, r.codes])),
      totalGrants: await n('role_permissions'),
      users: await n('users'),
      tokens: await n('access_tokens'),
      sessions: await n('sessions'),
      channels: await n('youtube_channels'),
      contents: await n('content_items'),
    };
  });
}

/**
 * Permisos de OpenAPI v0.3 (x-permissions): los explícitos y las acciones de
 * `kind.<acción>`, que se aplican al módulo del contenido (no todos los
 * módulos tienen todas las acciones: perfil y apariencia no se archivan).
 */
function openApiPermissions(): { explicit: Set<string>; kindActions: Set<string> } {
  const doc = parse(readVigente('05_api', 'Faro_de_Luz_OpenAPI_v0.3.yaml')) as {
    paths: Record<string, Record<string, { 'x-permissions'?: string }>>;
  };
  const explicit = new Set<string>();
  const kindActions = new Set<string>();
  for (const path of Object.values(doc.paths)) {
    for (const operation of Object.values(path)) {
      const expression = typeof operation === 'object' ? (operation['x-permissions'] ?? '') : '';
      for (const token of expression.match(/[a-z]+\.[a-z]+/g) ?? []) {
        const [scope = '', action = ''] = token.split('.');
        if (scope === 'kind') kindActions.add(action);
        else explicit.add(token);
      }
    }
  }
  return { explicit, kindActions };
}

describe('Seed institucional v0.4 sobre PostgreSQL real', () => {
  let first: Snapshot;
  let second: Snapshot;

  beforeAll(async () => {
    // Catálogo vacío, como tras la migración inicial (solo en la base *_test).
    await withPg(target, (c) => c.query('TRUNCATE roles, permissions, users CASCADE'));
    const before = await snapshot();
    expect(before.permissions).toHaveLength(0);
    const run1 = runNpm('db:seed', url);
    expect(run1.status, run1.output).toBe(0);
    first = await snapshot();
    const run2 = runNpm('db:seed', url);
    expect(run2.status, run2.output).toBe(0);
    second = await snapshot();
  });

  it('crea los tres roles institucionales', () => {
    expect(first.roles).toEqual(
      [
        { code: 'OWNER', name: 'Propietario' },
        { code: 'ADMIN', name: 'Administrador' },
        { code: 'EDITOR', name: 'Editor' },
      ].sort((a, b) => a.code.localeCompare(b.code)),
    );
  });

  it('27 permisos y 45 asignaciones: OWNER 27, ADMIN 14, EDITOR 4', () => {
    expect(first.permissions).toHaveLength(27);
    expect(first.totalGrants).toBe(45);
    expect(first.grants['OWNER']).toEqual(first.permissions.map((p) => p.code));
    expect(first.grants['ADMIN']).toEqual(ADMIN);
    expect(first.grants['EDITOR']).toEqual(EDITOR);
  });

  it('es idempotente: la segunda ejecución no duplica ni cambia nada', () => {
    expect(second).toEqual(first);
  });

  it('no existe youtube.verify y las seis capacidades approve no son delegables', () => {
    const codes = first.permissions.map((p) => p.code);
    expect(codes).not.toContain('youtube.verify');
    const approve = first.permissions.filter((p) => p.code.endsWith('.approve'));
    expect(approve.map((p) => p.code)).toEqual([
      'events.approve',
      'institutional.approve',
      'news.approve',
      'sermons.approve',
      'services.approve',
      'theme.approve',
    ]);
    expect(approve.every((p) => !p.delegable)).toBe(true);
  });

  it('las capacidades de EDITOR son delegables y ADMIN las posee', () => {
    const delegable = new Map(first.permissions.map((p) => [p.code, p.delegable]));
    for (const code of EDITOR) {
      expect(delegable.get(code), code).toBe(true);
      expect(first.grants['ADMIN']).toContain(code);
    }
  });

  it('los permisos coinciden con los que usa OpenAPI v0.3', () => {
    const modules = ['institutional', 'theme', 'news', 'sermons', 'events', 'services'];
    const { explicit, kindActions } = openApiPermissions();
    const codes = first.permissions.map((p) => p.code);
    // Todo permiso explícito de OpenAPI existe en la base...
    expect([...explicit].filter((code) => !codes.includes(code))).toEqual([]);
    // ...y todo permiso de la base lo usa alguna operación.
    const used = (code: string): boolean => {
      const [module = '', action = ''] = code.split('.');
      return explicit.has(code) || (modules.includes(module) && kindActions.has(action));
    };
    expect(codes.filter((code) => !used(code))).toEqual([]);
  });

  it('no crea cuentas, credenciales, sesiones, canales ni contenidos', () => {
    expect({
      users: second.users,
      tokens: second.tokens,
      sessions: second.sessions,
      channels: second.channels,
      contents: second.contents,
    }).toEqual({ users: 0, tokens: 0, sessions: 0, channels: 0, contents: 0 });
  });

  it('se niega a ejecutarse con NODE_ENV=production', () => {
    const previous = process.env['NODE_ENV'];
    process.env['NODE_ENV'] = 'production';
    try {
      const run = runNpm('db:seed', url);
      expect(run.status).not.toBe(0);
      expect(run.output).toContain('NODE_ENV=production');
    } finally {
      if (previous === undefined) delete process.env['NODE_ENV'];
      else process.env['NODE_ENV'] = previous;
    }
  });
});

describe('Pruebas de integridad originales (tests/integrity.sql) sobre PostgreSQL real', () => {
  it('24 rechazos esperados, fixtures positivos y ROLLBACK sin dejar datos', async () => {
    const sql = readVigente('03_datos', 'paquete-bd-v0.3', 'tests', 'integrity.sql');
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
