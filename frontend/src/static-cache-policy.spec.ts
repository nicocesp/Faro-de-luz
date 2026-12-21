import { join } from 'node:path';
import { cacheControlFor, IMMUTABLE, NO_STORE, REVALIDATE } from './static-cache-policy';

const root = join('/srv', 'dist', 'browser');
const policy = (file: string) => cacheControlFor(join(root, file), root);

describe('cacheControlFor', () => {
  it.each(['index.csr.html', 'index.html', 'pagina.HTML'])('%s → no-store', (file) => {
    expect(policy(file)).toBe(NO_STORE);
  });

  it.each([
    'main-ZQJWIT76.js',
    'chunk-B-BrUxY6.js',
    'polyfills-ABCDEFGH.js',
    'styles-UTTTUV6J.css',
    'media/fuente-1A2B3C4D.woff2',
  ])('%s (versionado por hash) → caché de un año', (file) => {
    expect(policy(file)).toBe(IMMUTABLE);
  });

  it.each(['favicon.ico', 'robots.txt', 'iglesia-circasia.png', 'main.js', 'chunk-corto.js'])(
    '%s (sin hash) → revalidación',
    (file) => {
      expect(policy(file)).toBe(REVALIDATE);
    },
  );
});
