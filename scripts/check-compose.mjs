#!/usr/bin/env node
// Avisa si el proyecto de Docker Compose de esta copia ya lo está usando otra
// carpeta: compartirían contenedor y datos (R06). Ejecutar antes de
// `docker compose up` o `down -v`. Sale con código 1 si hay conflicto o si no
// puede comprobarlo. No modifica nada.
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..'));

function docker(args) {
  return execFileSync('docker', args, { cwd: root, encoding: 'utf8' });
}

let project;
let folders;
try {
  project = JSON.parse(docker(['compose', 'config', '--format', 'json'])).name;
  folders = docker([
    'ps',
    '--all',
    '--filter',
    `label=com.docker.compose.project=${project}`,
    '--format',
    '{{.Label "com.docker.compose.project.working_dir"}}',
  ])
    .split('\n')
    .filter(Boolean);
} catch {
  console.error('No se pudo comprobar: revisa que Docker esté en marcha y que exista .env.');
  process.exit(1);
}

const normalize = (path) => {
  let real = path;
  try {
    real = realpathSync(path);
  } catch {
    // La carpeta de la otra copia ya no existe: se compara la ruta tal cual.
  }
  return process.platform === 'win32' ? real.toLowerCase() : real;
};
const others = [...new Set(folders)].filter((path) => normalize(path) !== normalize(root));

if (others.length > 0) {
  console.error(
    `CONFLICTO: el proyecto "${project}" ya lo usa otra copia (${others.join(', ')}).\n` +
      'Define otro COMPOSE_PROJECT_NAME y POSTGRES_PORT en el .env de esta copia.',
  );
  process.exit(1);
}
console.log(`OK: el proyecto "${project}" no lo usa otra carpeta.`);
