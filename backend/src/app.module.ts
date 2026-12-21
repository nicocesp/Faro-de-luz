import { type DynamicModule, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ApiExceptionFilter } from './common/errors/api-exception.filter.js';
import { OriginGuard } from './common/security/origin.guard.js';
import type { AppConfig } from './config/app-config.js';
import { AppConfigModule } from './config/app-config.module.js';
import { PersistenceModule } from './infrastructure/persistence/persistence.module.js';
import { HealthModule } from './modules/health/health.module.js';

/**
 * Módulo raíz. Recibe la configuración ya validada. Los guards globales se
 * ejecutan en orden: primero el límite de solicitudes y después el origen.
 * Los módulos de negocio (auth, content, services...) se añaden aquí en sus fases.
 */
@Module({})
export class AppModule {
  static register(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      imports: [
        AppConfigModule.forRoot(config),
        ThrottlerModule.forRoot({
          throttlers: [{ ttl: config.rateLimit.ttlMs, limit: config.rateLimit.max }],
        }),
        PersistenceModule,
        HealthModule,
      ],
      providers: [
        { provide: APP_FILTER, useClass: ApiExceptionFilter },
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        { provide: APP_GUARD, useClass: OriginGuard },
      ],
    };
  }
}
