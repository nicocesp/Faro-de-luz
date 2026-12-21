import type { ExecutionContext } from '@nestjs/common';
import { loadConfig } from '../../config/app-config.js';
import { ApiException } from '../errors/api-error.js';
import { OriginGuard } from './origin.guard.js';

const guard = new OriginGuard(
  loadConfig({
    ALLOWED_ORIGINS: 'http://localhost:4200',
    DATABASE_URL: 'postgresql://faro:x@localhost:5433/faro_test',
  }),
);

function contextFor(method: string, origin?: string): ExecutionContext {
  const request = { method, headers: origin === undefined ? {} : { origin } };
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

describe('OriginGuard', () => {
  it.each(['GET', 'HEAD', 'OPTIONS'])('permite %s sin Origin', (method) => {
    expect(guard.canActivate(contextFor(method))).toBe(true);
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('permite %s con un origen permitido', (method) => {
    expect(guard.canActivate(contextFor(method, 'http://localhost:4200'))).toBe(true);
  });

  it.each([
    ['sin Origin', undefined],
    ['con otro origen', 'https://atacante.example'],
    ['con un origen parecido', 'http://localhost:4200.atacante.example'],
    ['con Origin null', 'null'],
  ])('rechaza una mutación %s con 403 CSRF_INVALID', (_case, origin) => {
    expect.assertions(2);
    try {
      guard.canActivate(contextFor('POST', origin));
    } catch (error) {
      expect(error).toBeInstanceOf(ApiException);
      expect((error as ApiException).code).toBe('CSRF_INVALID');
    }
  });
});
