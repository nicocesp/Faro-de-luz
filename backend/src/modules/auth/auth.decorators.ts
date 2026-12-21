import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import type { AuthContext } from './auth-context.js';

export const IS_PUBLIC = Symbol('IS_PUBLIC');
export const REQUIRED_PERMISSIONS = Symbol('REQUIRED_PERMISSIONS');

/** Ruta sin sesión (portal, health, login, recuperación, invitación). */
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(IS_PUBLIC, true);

export interface PermissionRequirement {
  readonly all?: readonly string[];
  readonly any?: readonly string[];
}

/** Exige todos los permisos indicados (AND). */
export const RequirePermissions = (...codes: string[]): MethodDecorator & ClassDecorator =>
  SetMetadata(REQUIRED_PERMISSIONS, { all: codes } satisfies PermissionRequirement);

/** Exige al menos uno de los permisos indicados (OR). */
export const RequireAnyPermission = (...codes: string[]): MethodDecorator & ClassDecorator =>
  SetMetadata(REQUIRED_PERMISSIONS, { any: codes } satisfies PermissionRequirement);

/** Inyecta el AuthContext de la solicitud (solo en rutas protegidas). */
export const CurrentAuth = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthContext => {
    const auth = context.switchToHttp().getRequest<FastifyRequest>().auth;
    if (!auth) throw new Error('CurrentAuth usado en una ruta sin sesión');
    return auth;
  },
);
