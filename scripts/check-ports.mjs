#!/usr/bin/env node
// Comprueba que los puertos de desarrollo están libres antes de arrancar.
// Uso: node scripts/check-ports.mjs [puerto ...]   (por defecto 3000 4200 5433)
// Multiplataforma (Windows, macOS, Linux): intenta abrir cada puerto en 127.0.0.1.
import { createServer } from 'node:net';

const DEFAULTS = [
  { port: 3000, uso: 'backend NestJS (PORT)' },
  { port: 4200, uso: 'frontend ng serve' },
  { port: 5433, uso: 'PostgreSQL Docker (POSTGRES_PORT)' },
];

const requested = process.argv.slice(2).map(Number).filter(Number.isInteger);
const ports = requested.length ? requested.map((port) => ({ port, uso: '' })) : DEFAULTS;

function isFree(port) {
  return new Promise((resolve) => {
    const server = createServer()
      .once('error', () => resolve(false))
      .once('listening', () => server.close(() => resolve(true)))
      .listen(port, '127.0.0.1');
  });
}

let busy = 0;
for (const { port, uso } of ports) {
  const free = await isFree(port);
  if (!free) busy += 1;
  console.log(`${free ? 'LIBRE ' : 'OCUPADO'} ${port} ${uso}`);
}
process.exit(busy ? 1 : 0);
