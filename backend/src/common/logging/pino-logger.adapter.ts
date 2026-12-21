import type { LoggerService } from '@nestjs/common';
import type { FastifyBaseLogger } from 'fastify';

/**
 * Adapter: hace que el logger interno de Nest escriba en el mismo logger pino
 * de Fastify, de modo que todo el proceso emite JSON estructurado en un único
 * flujo (arranque, rutas, solicitudes y errores).
 */
export class PinoLoggerAdapter implements LoggerService {
  constructor(private readonly logger: FastifyBaseLogger) {}

  log(message: unknown, ...params: unknown[]): void {
    this.logger.info({ context: contextOf(params) }, String(message));
  }

  error(message: unknown, ...params: unknown[]): void {
    const [stack] = params;
    this.logger.error(
      {
        context: contextOf(params),
        ...(typeof stack === 'string' && params.length > 1 ? { stack } : {}),
      },
      String(message),
    );
  }

  warn(message: unknown, ...params: unknown[]): void {
    this.logger.warn({ context: contextOf(params) }, String(message));
  }

  debug(message: unknown, ...params: unknown[]): void {
    this.logger.debug({ context: contextOf(params) }, String(message));
  }

  verbose(message: unknown, ...params: unknown[]): void {
    this.logger.trace({ context: contextOf(params) }, String(message));
  }

  fatal(message: unknown, ...params: unknown[]): void {
    this.logger.fatal({ context: contextOf(params) }, String(message));
  }
}

/** Nest pasa el contexto (nombre de la clase) como último argumento de texto. */
function contextOf(params: readonly unknown[]): string | undefined {
  const last = params.at(-1);
  return typeof last === 'string' ? last : undefined;
}
