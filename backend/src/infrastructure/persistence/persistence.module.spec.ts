import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '../../../generated/prisma/client.js';
import { APP_CONFIG, loadConfig } from '../../config/app-config.js';
import { AppConfigModule } from '../../config/app-config.module.js';
import { PersistenceModule } from './persistence.module.js';
import { PrismaLifecycle } from './prisma-lifecycle.js';

// Puerto cerrado: si algo intentara conectar durante estas pruebas, fallaría.
const config = loadConfig({
  ALLOWED_ORIGINS: 'http://localhost:4200',
  DATABASE_URL: 'postgresql://faro:x@127.0.0.1:1/faro_unit_sin_conexion',
});

async function compile() {
  return Test.createTestingModule({
    imports: [AppConfigModule.forRoot(config), PersistenceModule],
  }).compile();
}

describe('PersistenceModule', () => {
  it('expone un único PrismaClient compartido sin conectar al crearse', async () => {
    const moduleRef = await compile();
    const first = moduleRef.get(PrismaClient);
    expect(typeof first.$queryRaw).toBe('function');
    expect(typeof first.permission.findMany).toBe('function');
    expect(moduleRef.get(PrismaClient) === first).toBe(true);
    await moduleRef.close();
  });

  it('desconecta el cliente al cerrar la aplicación', async () => {
    const moduleRef = await compile();
    const prisma = moduleRef.get(PrismaClient);
    const disconnect = vi.spyOn(prisma, '$disconnect');
    await moduleRef.close();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it('el ciclo de vida solo delega en $disconnect', async () => {
    const prisma = { $disconnect: vi.fn().mockResolvedValue(undefined) };
    await new PrismaLifecycle(prisma as unknown as PrismaClient).onApplicationShutdown();
    expect(prisma.$disconnect).toHaveBeenCalledTimes(1);
  });

  it('usa la configuración validada inyectada', async () => {
    const moduleRef = await compile();
    expect(moduleRef.get(APP_CONFIG)).toBe(config);
    await moduleRef.close();
  });
});
