import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import { RequestMethod, type Type } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createApp } from '../src/bootstrap/create-app.js';
import { loadConfig } from '../src/config/app-config.js';
import { AuditController } from '../src/modules/audit/audit.controller.js';
import {
  IS_PUBLIC,
  type PermissionRequirement,
  REQUIRED_PERMISSIONS,
} from '../src/modules/authorization/auth.decorators.js';
import { AuthController } from '../src/modules/auth/auth.controller.js';
import { HealthController } from '../src/modules/health/health.controller.js';
import { UsersController } from '../src/modules/users/users.controller.js';

/**
 * Matriz de endpoints de la Fase 03 frente al contrato OpenAPI v0.3: la API
 * registra exactamente /health y las 16 operaciones de la fase (8 auth, 7 users,
 * 1 audit), todas existen en el contrato y su protección coincide con
 * x-permissions. No hay rutas inventadas ni controladores vacíos.
 */
interface Operation {
  operationId: string;
  'x-permissions': string;
}
// Extracto técnico del contrato (solo las rutas publicadas). La validación
// privada comprueba que coincide con el OpenAPI original.
const contract = JSON.parse(
  readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'contrato-api.json'),
    'utf8',
  ),
) as Record<string, Operation>;

const PHASE_03 = [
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

interface Route {
  method: string;
  path: string;
  protection: string;
}

/** Rutas declaradas en los controladores, con la protección que aplican los guards. */
function declaredRoutes(): Route[] {
  const controllers: Type[] = [HealthController, AuthController, UsersController, AuditController];
  return controllers.flatMap((controller) => {
    const base = String(Reflect.getMetadata(PATH_METADATA, controller) ?? '');
    const prototype = controller.prototype as Record<string, unknown>;
    return Object.getOwnPropertyNames(prototype).flatMap((name) => {
      const handler = prototype[name];
      if (typeof handler !== 'function' || name === 'constructor') return [];
      const sub = Reflect.getMetadata(PATH_METADATA, handler) as string | undefined;
      if (sub === undefined) return [];
      const method = String(RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler) as number]);
      const isPublic =
        Reflect.getMetadata(IS_PUBLIC, handler) === true ||
        Reflect.getMetadata(IS_PUBLIC, controller) === true;
      const requirement = (Reflect.getMetadata(REQUIRED_PERMISSIONS, handler) ??
        Reflect.getMetadata(REQUIRED_PERMISSIONS, controller)) as PermissionRequirement | undefined;
      const protection = isPublic
        ? 'PUBLIC'
        : requirement?.all
          ? requirement.all.join(' AND ')
          : requirement?.any
            ? requirement.any.join(' OR ')
            : 'SESSION';
      const path = `/${[base, sub].filter(Boolean).join('/')}`
        .replace(/\/+/g, '/')
        .replace(/\/$/, '');
      return [{ method, path, protection }];
    });
  });
}

function contractOperation(route: Route): Operation | undefined {
  const template = route.path.replace(/:(\w+)/g, '{$1}');
  return contract[`${route.method} ${template}`];
}

describe('matriz de endpoints frente a OpenAPI v0.3', () => {
  const routes = declaredRoutes();

  it('los controladores declaran /health y exactamente las 16 operaciones de la Fase 03', () => {
    const ids = routes.map(
      (route) => contractOperation(route)?.operationId ?? `?? ${route.method} ${route.path}`,
    );
    expect(ids.sort()).toEqual(['health', ...PHASE_03].sort());
  });

  it('la protección de cada ruta coincide con x-permissions del contrato', () => {
    for (const route of routes) {
      const operation = contractOperation(route);
      const expected = operation?.['x-permissions'];
      // ORIGIN y PUBLIC del contrato son rutas sin sesión; ORIGIN lo exige OriginGuard en mutaciones.
      const normalized = expected === 'ORIGIN' ? 'PUBLIC' : expected;
      expect({ route: `${route.method} ${route.path}`, protection: route.protection }).toEqual({
        route: `${route.method} ${route.path}`,
        protection: normalized,
      });
    }
  });

  it('Fastify registra solo esas rutas (sin rutas adicionales ni de prueba)', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      ALLOWED_ORIGINS: 'http://localhost:4200',
      DATABASE_URL: 'postgresql://faro:x@127.0.0.1:1/faro_e2e_sin_conexion',
    });
    const app: NestFastifyApplication = await createApp(config);
    const registered: string[] = [];
    app
      .getHttpAdapter()
      .getInstance()
      .addHook('onRoute', (route) => {
        const methods = Array.isArray(route.method) ? route.method : [route.method];
        for (const method of methods) {
          if (method !== 'HEAD' && method !== 'OPTIONS') registered.push(`${method} ${route.url}`);
        }
      });
    await app.init();
    await app.close();
    const expected = routes.map((route) => `${route.method} /api/v1${route.path}`);
    expect(registered.sort()).toEqual(expected.sort());
    expect(registered).toHaveLength(17);
  });
});
