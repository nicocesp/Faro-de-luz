import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  expectedContract,
  expectedIntegritySql,
  expectedPermissionUse,
  expectedPhysicalCatalog,
} from './fixtures.js';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
const read = (file: string): string => readFileSync(join(dir, file), 'utf8');
const json = (file: string): unknown => JSON.parse(read(file));

describe('los fixtures públicos son fieles a los originales', () => {
  it('contrato de las 17 rutas publicadas (OpenAPI v0.3)', () => {
    const contract = expectedContract();
    expect(Object.keys(contract)).toHaveLength(17);
    expect(json('contrato-api.json')).toEqual(contract);
  });

  it('permisos que usa el contrato completo', () => {
    expect(json('permisos-contrato.json')).toEqual(expectedPermissionUse());
  });

  it('catálogo físico y cifras del modelo (paquete BD v0.3)', () => {
    expect(json('catalogo-fisico.json')).toEqual(expectedPhysicalCatalog());
  });

  it('pruebas de integridad SQL (tests/integrity.sql sin comentarios)', () => {
    expect(read('integridad.sql')).toBe(expectedIntegritySql());
  });
});
