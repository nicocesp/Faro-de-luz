import {
  AngularNodeAppEngine,
  createNodeRequestHandler,
  isMainModule,
  writeResponseToNodeResponse,
} from '@angular/ssr/node';
import express from 'express';
import { join } from 'node:path';

const browserDistFolder = join(import.meta.dirname, '../browser');

const app = express();
app.disable('x-powered-by');

// Hosts permitidos para SSR: localhost por defecto; en producción, NG_ALLOWED_HOSTS.
const angularApp = new AngularNodeAppEngine();

/**
 * Archivos estáticos con hash en el nombre: se pueden almacenar un año.
 * El reenvío de /api/v1 al backend en producción se define con el despliegue
 * (DOC-15 §9); en desarrollo lo hace proxy.conf.mjs.
 */
app.use(
  express.static(browserDistFolder, {
    maxAge: '1y',
    index: false,
    redirect: false,
  }),
);

/** El resto de solicitudes se resuelven con Angular (SSR o página base CSR). */
app.use((req, res, next) => {
  angularApp
    .handle(req)
    .then((response) => {
      if (response) {
        return writeResponseToNodeResponse(response, res);
      }
      next();
      return undefined;
    })
    .catch(next);
});

if (isMainModule(import.meta.url) || process.env['pm_id']) {
  const port = Number(process.env['PORT'] ?? 4000);
  const host = process.env['HOST'] ?? '127.0.0.1';
  const server = app.listen(port, host, (error) => {
    if (error) {
      throw error;
    }
    console.log(`Servidor SSR escuchando en http://${host}:${String(port)}`);
  });

  // Apagado ordenado: deja de aceptar conexiones y termina las solicitudes en curso.
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => {
      server.close(() => process.exit(0));
    });
  }
}

/** Manejador usado por Angular CLI (servidor de desarrollo y build). */
export const reqHandler = createNodeRequestHandler(app);
