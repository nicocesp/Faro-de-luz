import type { FastifyBaseLogger } from 'fastify';
import { PinoLoggerAdapter } from './pino-logger.adapter.js';

function fakeLogger() {
  const calls: { level: string; bindings: unknown; message: string }[] = [];
  const record =
    (level: string) =>
    (bindings: unknown, message: string): void => {
      calls.push({ level, bindings, message });
    };
  const logger = {
    info: record('info'),
    error: record('error'),
    warn: record('warn'),
    debug: record('debug'),
    trace: record('trace'),
    fatal: record('fatal'),
  } as unknown as FastifyBaseLogger;
  return { logger, calls };
}

describe('PinoLoggerAdapter', () => {
  it('traduce cada nivel de Nest a su nivel pino con el contexto', () => {
    const { logger, calls } = fakeLogger();
    const adapter = new PinoLoggerAdapter(logger);
    adapter.log('iniciado', 'NestFactory');
    adapter.warn('aviso', 'Ctx');
    adapter.debug('detalle', 'Ctx');
    adapter.verbose('traza', 'Ctx');
    adapter.fatal('caída', 'Ctx');
    expect(calls.map(({ level }) => level)).toEqual(['info', 'warn', 'debug', 'trace', 'fatal']);
    expect(calls[0]).toEqual({
      level: 'info',
      bindings: { context: 'NestFactory' },
      message: 'iniciado',
    });
  });

  it('conserva la traza en error(message, stack, context)', () => {
    const { logger, calls } = fakeLogger();
    new PinoLoggerAdapter(logger).error('falló', 'Error: x\n    at y', 'ExceptionHandler');
    expect(calls[0]).toEqual({
      level: 'error',
      bindings: { context: 'ExceptionHandler', stack: 'Error: x\n    at y' },
      message: 'falló',
    });
  });
});
