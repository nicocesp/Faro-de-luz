import { Global, Module } from '@nestjs/common';
import { PrismaClient } from '../../../generated/prisma/client.js';
import { APP_CONFIG, type AppConfig } from '../../config/app-config.js';
import { createPrismaClient } from './prisma-client.factory.js';
import { PrismaLifecycle } from './prisma-lifecycle.js';

/**
 * Persistencia compartida. Exporta un único PrismaClient por aplicación (el
 * alcance singleton de Nest); los módulos de negocio lo inyectan con
 * `@Inject(PrismaClient)` importando este módulo. No ejecuta migraciones ni
 * seeds: son comandos explícitos (npm run db:migrate / db:seed). Es global
 * (Fase 03) para que auth, users y audit no tengan que importarlo uno a uno.
 */
@Global()
@Module({
  providers: [
    {
      provide: PrismaClient,
      useFactory: (config: AppConfig) => createPrismaClient(config.database),
      inject: [APP_CONFIG],
    },
    PrismaLifecycle,
  ],
  exports: [PrismaClient],
})
export class PersistenceModule {}
