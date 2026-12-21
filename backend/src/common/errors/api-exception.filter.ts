import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiException, type ApiErrorBody } from './api-error.js';
import { defaultErrorFor } from './http-error-mapping.js';

/** Errores propios de Fastify (cuerpo demasiado grande, JSON inválido, etc.). */
function fastifyClientStatus(exception: unknown): number | undefined {
  if (typeof exception !== 'object' || exception === null) return undefined;
  const status = (exception as { statusCode?: unknown }).statusCode;
  return typeof status === 'number' && status >= 400 && status < 500 ? status : undefined;
}

/**
 * Filtro global: traduce cualquier excepción al cuerpo Error del contrato.
 * Nunca expone trazas, mensajes internos ni detalles de infraestructura; los
 * errores inesperados se registran con su traza y el requestId.
 */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<FastifyRequest>();
    const reply = http.getResponse<FastifyReply>();

    const body = this.toBody(exception, request.id);
    if (body.status >= 500) {
      // request.log ya incluye el requestId en cada línea.
      request.log.error({ err: exception }, 'Error no controlado');
    }

    if (exception instanceof ApiException && exception.retryAfterSeconds !== undefined) {
      void reply.header('Retry-After', String(exception.retryAfterSeconds));
    }
    void reply
      .status(body.status)
      .header('Cache-Control', 'no-store')
      .header('Content-Type', 'application/json; charset=utf-8')
      .send(body);
  }

  private toBody(exception: unknown, requestId: string): ApiErrorBody {
    if (exception instanceof ApiException) {
      return {
        status: exception.getStatus(),
        code: exception.code,
        message: exception.message,
        requestId,
        ...(exception.fieldErrors?.length ? { fieldErrors: exception.fieldErrors } : {}),
      };
    }
    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : (fastifyClientStatus(exception) ?? HttpStatus.INTERNAL_SERVER_ERROR);
    const { code, message } = defaultErrorFor(status);
    return { status, code, message, requestId };
  }
}
