/**
 * Deriva de los documentos originales los datos técnicos mínimos que usan las
 * pruebas públicas (backend/test/fixtures/). Nunca los deriva del código
 * evaluado. `fixtures-publicos.contract-spec.ts` comprueba, en la validación
 * privada, que los archivos publicados siguen siendo fieles a los originales.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { parseCatalog } from '../integration/physical-catalog.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const vigente = (...parts: string[]): string =>
  readFileSync(join(root, 'docs', 'vigente', ...parts), 'utf8');
const bd = (...parts: string[]): string => vigente('03_datos', 'paquete-bd-v0.3', ...parts);

/** /health más las 16 operaciones de la Fase 03 (autenticación, colaboradores y auditoría). */
const PUBLISHED_OPERATIONS = [
  'health',
  'login',
  'getMe',
  'getCsrf',
  'logout',
  'requestRecovery',
  'completeRecovery',
  'acceptInvitation',
  'changeOwnPassword',
  'listUsers',
  'getPermissionCatalog',
  'inviteUser',
  'getUser',
  'updateUser',
  'replaceUserAccess',
  'resendInvitation',
  'listAudit',
];

interface Operation {
  operationId?: string;
  'x-permissions'?: string;
}

function openApiPaths(): Record<string, Record<string, Operation>> {
  return (
    parse(vigente('05_api', 'Faro_de_Luz_OpenAPI_v0.3.yaml')) as {
      paths: Record<string, Record<string, Operation>>;
    }
  ).paths;
}

export function expectedContract(): Record<string, Required<Operation>> {
  const result: Record<string, Required<Operation>> = {};
  for (const [path, item] of Object.entries(openApiPaths())) {
    for (const [method, operation] of Object.entries(item)) {
      const id = operation.operationId ?? '';
      if (!PUBLISHED_OPERATIONS.includes(id)) continue;
      result[`${method.toUpperCase()} ${path}`] = {
        operationId: id,
        'x-permissions': operation['x-permissions'] ?? '',
      };
    }
  }
  return result;
}

/**
 * Permisos que usa el contrato (x-permissions): los explícitos y las acciones de
 * `kind.<acción>`, que se aplican al módulo del contenido.
 */
export function expectedPermissionUse(): { explicit: string[]; kindActions: string[] } {
  const explicit = new Set<string>();
  const kindActions = new Set<string>();
  for (const item of Object.values(openApiPaths())) {
    for (const operation of Object.values(item)) {
      const expression = typeof operation === 'object' ? (operation['x-permissions'] ?? '') : '';
      for (const token of expression.match(/[a-z]+\.[a-z]+/g) ?? []) {
        const [scope = '', action = ''] = token.split('.');
        if (scope === 'kind') kindActions.add(action);
        else explicit.add(token);
      }
    }
  }
  return { explicit: [...explicit].sort(), kindActions: [...kindActions].sort() };
}

export function expectedPhysicalCatalog() {
  const stats = JSON.parse(bd('stats.json')) as Record<string, unknown>;
  const counts = [
    'tables',
    'columns',
    'foreign_keys',
    'enums',
    'checks',
    'unique_indexes',
    'other_indexes',
  ];
  return {
    stats: Object.fromEntries(counts.map((key) => [key, stats[key] as number])),
    ...parseCatalog(bd('MER_fisico_catalogo.md')),
  };
}

/** `SQLSTATE restricción` de cada rechazo de tests/integrity.sql, ordenados. */
export function expectedRejections(): string[] {
  const calls = bd('tests', 'integrity.sql').matchAll(/\$x\$,'(\d{5})','([a-z_]+)'\);/g);
  return [...calls].map((m) => `${m[1] ?? ''} ${m[2] ?? ''}`).sort();
}
