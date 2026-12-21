import { basename, extname, relative, sep } from 'node:path';

/** Recursos con hash en el nombre: su contenido nunca cambia bajo la misma URL. */
export const IMMUTABLE = 'public, max-age=31536000, immutable';
/** Recursos sin hash (favicon, archivos de public/): se revalidan con ETag en cada uso. */
export const REVALIDATE = 'no-cache';
/** HTML base: debe reflejar siempre el último despliegue (DOC-15 §2). */
export const NO_STORE = 'no-store';

/** Nombres que genera Angular con hash de contenido (outputHashing: all). */
const HASHED_BUNDLE = /^(?:chunk|main|polyfills|styles|worker)-[A-Za-z0-9_-]{8}\.(?:js|css)$/;

/**
 * Cache-Control de un archivo de dist/browser. Solo los nombres que Angular
 * versiona con hash se almacenan a largo plazo; un archivo de public/ con un
 * guion en el nombre no se confunde con uno versionado.
 */
export function cacheControlFor(filePath: string, browserRoot: string): string {
  if (extname(filePath).toLowerCase() === '.html') return NO_STORE;

  const relativePath = relative(browserRoot, filePath).split(sep).join('/');
  if (relativePath.startsWith('media/') || HASHED_BUNDLE.test(basename(filePath))) {
    return IMMUTABLE;
  }
  return REVALIDATE;
}
