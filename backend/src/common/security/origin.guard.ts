import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { APP_CONFIG, type AppConfig } from '../../config/app-config.js';
import { ApiException, ErrorCode } from '../errors/api-error.js';

const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Política inicial de acceso HTTP (DOC-15 §4): toda solicitud que modifica
 * estado debe traer un encabezado Origin idéntico a un origen permitido.
 * No sustituye al token CSRF ligado a sesión, que llega con la autenticación
 * (Fase 03); es la primera barrera y aplica también a solicitudes anónimas.
 */
@Injectable()
export class OriginGuard implements CanActivate {
  private readonly allowed: ReadonlySet<string>;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.allowed = new Set(config.allowedOrigins);
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    if (SAFE_METHODS.has(request.method)) return true;

    const origin = request.headers.origin;
    if (typeof origin === 'string' && this.allowed.has(origin)) return true;

    throw new ApiException(403, ErrorCode.CSRF_INVALID, 'Origen de la solicitud no permitido.');
  }
}
