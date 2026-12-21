import { type DynamicModule, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ApiExceptionFilter } from './common/errors/api-exception.filter.js';
import { OriginGuard } from './common/security/origin.guard.js';
import type { AppConfig } from './config/app-config.js';
import { AppConfigModule } from './config/app-config.module.js';
import { PersistenceModule } from './infrastructure/persistence/persistence.module.js';
import { AuditModule } from './modules/audit/audit.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { CsrfGuard, PermissionsGuard, SessionGuard } from './modules/auth/guards.js';
import { HealthModule } from './modules/health/health.module.js';
import { UsersModule } from './modules/users/users.module.js';

/**
 * Módulo raíz. Recibe la configuración ya validada. Los guards globales se
 * ejecutan en este orden: límite general de solicitudes, Origin exacto en
 * mutaciones, sesión (todas las rutas salvo @Public), integridad de mutaciones
 * (JSON en anónimas, X-CSRF-Token en autenticadas) y permisos efectivos.
 * Así, una solicitud rechazada nunca llega al controlador ni modifica datos.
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
        AuthModule,
        UsersModule,
        AuditModule,
      ],
      providers: [
        { provide: APP_FILTER, useClass: ApiExceptionFilter },
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        { provide: APP_GUARD, useClass: OriginGuard },
        { provide: APP_GUARD, useClass: SessionGuard },
        { provide: APP_GUARD, useClass: CsrfGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
      ],
    };
  }
}
