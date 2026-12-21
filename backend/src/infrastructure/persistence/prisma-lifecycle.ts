import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { PrismaClient } from '../../../generated/prisma/client.js';

/**
 * Cierra el pool de PostgreSQL cuando Nest se apaga (app.close(), que el
 * apagado ordenado invoca con SIGTERM/SIGINT). No contiene reglas de negocio.
 */
@Injectable()
export class PrismaLifecycle implements OnApplicationShutdown {
  constructor(@Inject(PrismaClient) private readonly prisma: PrismaClient) {}

  async onApplicationShutdown(): Promise<void> {
    await this.prisma.$disconnect();
  }
}
