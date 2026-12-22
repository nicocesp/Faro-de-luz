import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** La validación privada falla con un mensaje claro si faltan los originales. */
export default function requireOriginals(): void {
  const sums = join(
    dirname(fileURLToPath(import.meta.url)),
    '..',
    '..',
    '..',
    'docs',
    'vigente',
    'SHA256SUMS.txt',
  );
  if (!existsSync(sums)) {
    throw new Error(
      'Validación privada: faltan los documentos originales (docs/vigente/). ' +
        'No se publican con el repositorio; copia la carpeta antes de ejecutar este comando. ' +
        'La validación pública es `npm run verify`.',
    );
  }
}
