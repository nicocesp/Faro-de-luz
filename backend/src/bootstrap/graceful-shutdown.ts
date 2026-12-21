import type { INestApplication, LoggerService } from '@nestjs/common';

const SIGNALS = ['SIGTERM', 'SIGINT'] as const;

/**
 * Apagado ordenado: al recibir SIGTERM (Render, Docker) o SIGINT (Ctrl+C) deja
 * de aceptar conexiones, Fastify responde 503 a las nuevas solicitudes, espera
 * las que están en curso, ejecuta los hooks de cierre de Nest y sale con 0.
 * Si el cierre supera `timeoutMs`, termina con código 1 para no quedar colgado.
 */
export function registerGracefulShutdown(
  app: INestApplication,
  logger: LoggerService,
  timeoutMs = 10_000,
  exit: (code: number) => void = (code) => process.exit(code),
): void {
  let closing = false;
  const shutdown = (signal: string): void => {
    if (closing) return;
    closing = true;
    logger.log(`Señal ${signal} recibida: cerrando la aplicación`, 'Shutdown');
    const timer = setTimeout(() => {
      logger.error('El cierre superó el tiempo máximo; se fuerza la salida', undefined, 'Shutdown');
      exit(1);
    }, timeoutMs);
    timer.unref();
    app.close().then(
      () => {
        clearTimeout(timer);
        logger.log('Aplicación cerrada correctamente', 'Shutdown');
        exit(0);
      },
      (error: unknown) => {
        clearTimeout(timer);
        logger.error('Error durante el cierre', String(error), 'Shutdown');
        exit(1);
      },
    );
  };
  for (const signal of SIGNALS) process.once(signal, shutdown);
}
