import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiException, ErrorCode } from '../../common/errors/api-error.js';
import { CsrfService } from './csrf.service.js';
import {
  IS_PUBLIC,
  type PermissionRequirement,
  REQUIRED_PERMISSIONS,
} from '../authorization/auth.decorators.js';
import { clearedSessionCookie, readSessionToken } from './session-cookie.js';
import { SessionService } from './session.service.js';

const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);
export const CSRF_HEADER = 'x-csrf-token';

function isPublic(reflector: Reflector, context: ExecutionContext): boolean {
  return (
    reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC, [
      context.getHandler(),
      context.getClass(),
    ]) === true
  );
}

/**
 * Autenticación por defecto: toda ruta exige sesión válida salvo @Public().
 * Revalida en cada solicitud sesión, vigencia, revocación y usuario ACTIVE.
 * Si la cookie no sirve, responde 401 y pide al navegador borrarla.
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (isPublic(this.reflector, context)) return true;
    const http = context.switchToHttp();
    const request = http.getRequest<FastifyRequest>();
    const token = readSessionToken(request.headers.cookie);
    const auth = token ? await this.sessions.resolve(token, new Date()) : null;
    if (!auth) {
      if (request.headers.cookie?.includes('__Host-faro_session=')) {
        void http.getResponse<FastifyReply>().header('set-cookie', clearedSessionCookie());
      }
      throw new ApiException(401, ErrorCode.UNAUTHENTICATED, 'Debes iniciar sesión.');
    }
    request.auth = auth;
    return true;
  }
}

/**
 * Integridad de solicitudes mutantes (DOC-15 §4). El OriginGuard global ya
 * exige Origin exacto. Además:
 * - anónimas (@Public): solo JSON (415 si no);
 * - autenticadas: X-CSRF-Token ligado a la sesión (403 CSRF_INVALID si falta o no coincide).
 */
@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly csrf: CsrfService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    if (SAFE_METHODS.has(request.method)) return true;
    if (isPublic(this.reflector, context)) {
      const type = request.headers['content-type'] ?? '';
      if (!/^application\/json(\s*;|$)/i.test(type)) {
        throw new ApiException(
          415,
          ErrorCode.UNSUPPORTED_MEDIA_TYPE,
          'Envía los datos en formato JSON.',
        );
      }
      return true;
    }
    if (!request.auth || !this.csrf.isValid(request.auth.sessionId, request.headers[CSRF_HEADER])) {
      throw new ApiException(
        403,
        ErrorCode.CSRF_INVALID,
        'La solicitud no se pudo verificar. Recarga la página.',
      );
    }
    return true;
  }
}

/** Autorización declarativa con permisos efectivos del backend (AND / OR). */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requirement = this.reflector.getAllAndOverride<PermissionRequirement | undefined>(
      REQUIRED_PERMISSIONS,
      [context.getHandler(), context.getClass()],
    );
    if (!requirement) return true;
    const permissions = context.switchToHttp().getRequest<FastifyRequest>().auth?.permissions;
    const allowed =
      permissions !== undefined &&
      (requirement.all ?? []).every((code) => permissions.has(code)) &&
      (requirement.any === undefined || requirement.any.some((code) => permissions.has(code)));
    if (!allowed)
      throw new ApiException(403, ErrorCode.FORBIDDEN, 'No tienes permiso para esta acción.');
    return true;
  }
}
