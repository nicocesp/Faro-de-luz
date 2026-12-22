import { Controller, Get, Header } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../authorization/auth.decorators.js';

export interface HealthResponse {
  readonly status: 'ok';
}

/**
 * GET /api/v1/health (operationId: health). Comprobación mínima de que el
 * proceso atiende solicitudes. Según el contrato no expone base de datos,
 * versiones ni configuración; la Fase 01 no tiene base de datos conectada, así
 * que no simula verificarla. Durante el apagado, Fastify responde 503.
 */
@Controller('health')
@Public()
@SkipThrottle()
export class HealthController {
  @Get()
  @Header('Cache-Control', 'no-store')
  check(): HealthResponse {
    return { status: 'ok' };
  }
}
