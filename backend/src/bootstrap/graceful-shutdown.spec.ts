import type { INestApplication, LoggerService } from '@nestjs/common';
import { registerGracefulShutdown } from './graceful-shutdown.js';

const silentLogger: LoggerService = { log: vi.fn(), error: vi.fn(), warn: vi.fn() };

afterEach(() => {
  process.removeAllListeners('SIGTERM');
  process.removeAllListeners('SIGINT');
  vi.useRealTimers();
});

describe('registerGracefulShutdown', () => {
  it('cierra la aplicación una sola vez y sale con 0', async () => {
    const close = vi.fn(() => Promise.resolve());
    const exit = vi.fn();
    registerGracefulShutdown({ close } as unknown as INestApplication, silentLogger, 1000, exit);

    process.emit('SIGTERM');
    process.emit('SIGINT');
    await vi.waitFor(() => {
      expect(exit).toHaveBeenCalledWith(0);
    });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('sale con 1 si el cierre falla', async () => {
    const exit = vi.fn();
    const close = () => Promise.reject(new Error('fallo'));
    registerGracefulShutdown({ close } as unknown as INestApplication, silentLogger, 1000, exit);
    process.emit('SIGTERM');
    await vi.waitFor(() => {
      expect(exit).toHaveBeenCalledWith(1);
    });
  });

  it('fuerza la salida con 1 si el cierre supera el tiempo máximo', () => {
    vi.useFakeTimers();
    const exit = vi.fn();
    const close = () => new Promise<void>(() => undefined);
    registerGracefulShutdown({ close } as unknown as INestApplication, silentLogger, 500, exit);
    process.emit('SIGTERM');
    vi.advanceTimersByTime(501);
    expect(exit).toHaveBeenCalledWith(1);
  });
});
