import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { createApp } from './bootstrap/create-app.js';
import { registerGracefulShutdown } from './bootstrap/graceful-shutdown.js';
import { ConfigValidationError, loadConfig } from './config/app-config.js';

async function bootstrap(): Promise<void> {
  const config = loadConfig(process.env);
  const app = await createApp(config);
  registerGracefulShutdown(app, new Logger());
  await app.listen({ host: config.host, port: config.port });
}

try {
  await bootstrap();
} catch (error: unknown) {
  // El logger aún puede no existir si falla la configuración: salida mínima a stderr.
  const message =
    error instanceof ConfigValidationError
      ? error.message
      : error instanceof Error
        ? (error.stack ?? error.message)
        : String(error);
  process.stderr.write(`${JSON.stringify({ level: 'fatal', msg: message })}\n`);
  process.exit(1);
}
