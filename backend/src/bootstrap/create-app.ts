import helmet from '@fastify/helmet';
import type { DynamicModule, NestApplicationOptions } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { LogController } from 'fastify';
import { AppModule } from '../app.module.js';
import { generateRequestId, REQUEST_ID_HEADER } from '../common/http/request-id.js';
import { createValidationPipe } from '../common/http/validation.js';
import { PinoLoggerAdapter } from '../common/logging/pino-logger.adapter.js';
import type { AppConfig } from '../config/app-config.js';
import { API_PREFIX } from './api-prefix.js';

/** Adaptador Fastify con límites, registro estructurado e identificador de solicitud. */
export function createFastifyAdapter(config: AppConfig): FastifyAdapter {
  return new FastifyAdapter({
    logger: {
      level: config.logLevel,
      redact: {
        paths: ['req.headers.cookie', 'req.headers.authorization', 'req.headers["x-csrf-token"]'],
        censor: '[oculto]',
      },
    },
    logController: new LogController({ requestIdLogLabel: 'requestId' }),
    genReqId: generateRequestId,
    trustProxy: config.trustProxy,
    bodyLimit: config.http.bodyLimitBytes,
    requestTimeout: config.http.requestTimeoutMs,
    return503OnClosing: true,
  });
}

/** Configuración transversal común a la aplicación real y a las pruebas e2e. */
export async function configureApp(app: NestFastifyApplication): Promise<NestFastifyApplication> {
  // API JSON: no carga recursos, por eso la CSP más restrictiva posible.
  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
    },
  });

  const fastify = app.getHttpAdapter().getInstance();
  // La API solo acepta JSON (DOC-15 §2): se quita el analizador text/plain que
  // Fastify trae por defecto; urlencoded no se registra (bodyParser: false).
  // La carga multipart de imágenes se añadirá con el módulo media.
  fastify.removeContentTypeParser('text/plain');
  fastify.addHook('onRequest', (request, reply, done) => {
    void reply.header(REQUEST_ID_HEADER, request.id);
    done();
  });

  app.setGlobalPrefix(API_PREFIX);
  app.useGlobalPipes(createValidationPipe());
  // Sin CORS: portal, CMS y API comparten origen mediante reverse proxy (DOC-15 §1).
  return app;
}

/** Crea la aplicación completa a partir de una configuración validada. */
export async function createApp(
  config: AppConfig,
  rootModule: DynamicModule = AppModule.register(config),
): Promise<NestFastifyApplication> {
  const adapter = createFastifyAdapter(config);
  // NestApplicationContextOptions es una clase sin métodos ni campos privados que
  // Nest documenta para recibir un objeto literal; no hay instancia que construir.
  // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment
  const options: NestApplicationOptions = {
    logger: new PinoLoggerAdapter(adapter.getInstance().log),
    bodyParser: false,
  };
  const app = await NestFactory.create<NestFastifyApplication>(rootModule, adapter, options);
  return configureApp(app);
}
