import 'reflect-metadata';
import { Body, Controller, Module, Post, type DynamicModule } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { IsString } from 'class-validator';
import { AppModule } from '../src/app.module.js';
import { createApp } from '../src/bootstrap/create-app.js';
import { loadConfig } from '../src/config/app-config.js';
import { Public } from '../src/modules/authorization/auth.decorators.js';

const ORIGIN = 'http://localhost:4200';
const config = loadConfig({
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  ALLOWED_ORIGINS: ORIGIN,
  BODY_LIMIT_BYTES: '2048',
  RATE_LIMIT_MAX: '5',
  // Estas pruebas no usan la base de datos. Prisma conecta de forma diferida:
  // con un puerto cerrado se comprueba que el arranque y /health no la tocan.
  DATABASE_URL: 'postgresql://faro:x@127.0.0.1:1/faro_e2e_sin_conexion',
});

class ProbeDto {
  @IsString()
  name!: string;
}

/**
 * Ruta mutante solo para pruebas: la Fase 01 no tiene endpoints de negocio,
 * pero los guards, el pipe y el filtro globales deben comprobarse sobre una.
 */
@Controller('__probe')
// Ajuste de Fase 03: la sesión es obligatoria por defecto; esta sonda es anónima.
@Public()
class ProbeController {
  @Post()
  create(@Body() body: ProbeDto): { name: string } {
    return { name: body.name };
  }

  @Post('boom')
  boom(): never {
    throw new Error('detalle interno que no debe filtrarse');
  }
}

@Module({})
class TestRootModule {
  static register(): DynamicModule {
    return {
      module: TestRootModule,
      imports: [AppModule.register(config)],
      controllers: [ProbeController],
    };
  }
}

let app: NestFastifyApplication;

beforeEach(async () => {
  app = await createApp(config, TestRootModule.register());
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterEach(async () => {
  await app.close();
});

const postProbe = (payload: string, headers: Record<string, string> = {}) =>
  app.inject({
    method: 'POST',
    url: '/api/v1/__probe',
    payload,
    headers: { 'content-type': 'application/json', origin: ORIGIN, ...headers },
  });

describe('GET /api/v1/health', () => {
  it('responde 200 {"status":"ok"} sin caché, según el contrato', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['content-type']).toContain('application/json');
  });

  it('incluye el identificador de solicitud y cabeceras de seguridad', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(response.headers['x-request-id']).toEqual(expect.any(String));
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['content-security-policy']).toContain("default-src 'none'");
  });

  it('no está sujeto al límite de solicitudes', async () => {
    for (let i = 0; i < 8; i += 1) {
      const response = await app.inject({ method: 'GET', url: '/api/v1/health' });
      expect(response.statusCode).toBe(200);
    }
  });

  it('solo existe bajo el prefijo /api/v1', async () => {
    const response = await app.inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(404);
  });
});

describe('manejo centralizado de errores', () => {
  it('ruta inexistente: 404 NOT_FOUND con el formato Error', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/no-existe',
      headers: { 'x-request-id': 'prueba-e2e-0001' },
    });
    expect(response.statusCode).toBe(404);
    expect(response.headers['cache-control']).toBe('no-store');
    const { message, ...rest } = response.json<Record<string, unknown>>();
    expect(rest).toEqual({ status: 404, code: 'NOT_FOUND', requestId: 'prueba-e2e-0001' });
    expect(typeof message).toBe('string');
  });

  it('cuerpo inválido según el DTO: 400 INVALID_REQUEST con fieldErrors', async () => {
    const response = await postProbe(JSON.stringify({ name: 1, extra: true }));
    expect(response.statusCode).toBe(400);
    const body = response.json<{ code: string; fieldErrors: { field: string }[] }>();
    expect(body.code).toBe('INVALID_REQUEST');
    expect(body.fieldErrors.map((error) => error.field).sort()).toEqual(['extra', 'name']);
  });

  it('JSON mal formado: 400 INVALID_REQUEST', async () => {
    const response = await postProbe('{mal');
    expect(response.statusCode).toBe(400);
    expect(response.json<{ code: string }>().code).toBe('INVALID_REQUEST');
  });

  it('cuerpo mayor que BODY_LIMIT_BYTES: 413 PAYLOAD_TOO_LARGE', async () => {
    const response = await postProbe(JSON.stringify({ name: 'x'.repeat(4096) }));
    expect(response.statusCode).toBe(413);
    expect(response.json<{ code: string }>().code).toBe('PAYLOAD_TOO_LARGE');
  });

  it.each(['application/x-www-form-urlencoded', 'text/plain', 'multipart/form-data; boundary=x'])(
    'tipo de contenido %s: 415 UNSUPPORTED_MEDIA_TYPE',
    async (contentType) => {
      const response = await postProbe('name=x', { 'content-type': contentType });
      expect(response.statusCode).toBe(415);
      expect(response.json<{ code: string }>().code).toBe('UNSUPPORTED_MEDIA_TYPE');
    },
  );

  it('error inesperado: 500 INTERNAL_ERROR sin filtrar detalles internos', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/__probe/boom',
      // Ajuste Fase 03: las mutaciones anónimas deben ser JSON (CsrfGuard).
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      payload: '{}',
    });
    expect(response.statusCode).toBe(500);
    expect(response.json<{ code: string }>().code).toBe('INTERNAL_ERROR');
    expect(response.body).not.toContain('detalle interno');
    expect(response.body).not.toContain('at ');
  });
});

describe('política de acceso HTTP', () => {
  it('acepta una mutación con Origin permitido', async () => {
    const response = await postProbe(JSON.stringify({ name: 'Faro' }));
    expect(response.statusCode).toBe(201);
    expect(response.json()).toEqual({ name: 'Faro' });
  });

  it('rechaza una mutación sin Origin: 403 CSRF_INVALID', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/__probe',
      payload: { name: 'Faro' },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json<{ code: string }>().code).toBe('CSRF_INVALID');
  });

  it('rechaza una mutación desde otro origen: 403 CSRF_INVALID', async () => {
    const response = await postProbe(JSON.stringify({ name: 'Faro' }), {
      origin: 'https://atacante.example',
    });
    expect(response.statusCode).toBe(403);
  });

  it('no habilita CORS para otros orígenes', async () => {
    const response = await app.inject({
      method: 'OPTIONS',
      url: '/api/v1/__probe',
      headers: { origin: 'https://atacante.example', 'access-control-request-method': 'POST' },
    });
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('limita las solicitudes: 429 RATE_LIMITED con Retry-After', async () => {
    let last = await postProbe(JSON.stringify({ name: 'Faro' }));
    for (let i = 0; i < 5; i += 1) last = await postProbe(JSON.stringify({ name: 'Faro' }));
    expect(last.statusCode).toBe(429);
    expect(last.json<{ code: string }>().code).toBe('RATE_LIMITED');
    expect(Number(last.headers['retry-after'])).toBeGreaterThan(0);
  });
});
