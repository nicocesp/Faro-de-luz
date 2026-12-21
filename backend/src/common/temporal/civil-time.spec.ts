// Las seis pruebas originales del paquete BD v0.3 (tests/civil-time.test.mjs),
// trasladadas a Vitest sin cambiar casos ni expectativas.
import {
  civilDateToPrisma,
  localTimeToPrisma,
  prismaToCivilDate,
  prismaToLocalTime,
} from './civil-time.js';

describe('civil-time (paquete BD v0.3)', () => {
  it('fecha civil preserva día y año incluso al inicio del calendario', () => {
    for (const s of ['2026-12-17', '2024-02-29', '0001-01-01', '0099-01-01', '9999-12-31']) {
      expect(prismaToCivilDate(civilDateToPrisma(s))).toBe(s);
    }
  });

  it('rechazo de días inexistentes y formatos ambiguos', () => {
    for (const s of [
      '2026-02-29',
      '2026-04-31',
      '0000-01-01',
      '2026-13-01',
      '17/12/2026',
      '2026-12-17T00:00:00Z',
      '',
    ]) {
      expect(() => civilDateToPrisma(s)).toThrow(RangeError);
    }
  });

  it('hora se ancla en UTC y conserva segundos', () => {
    expect(localTimeToPrisma('18:30').toISOString()).toBe('1970-01-01T18:30:00.000Z');
    expect(prismaToLocalTime(localTimeToPrisma('23:59:59'))).toBe('23:59:59');
    expect(prismaToLocalTime(localTimeToPrisma('00:00'))).toBe('00:00:00');
  });

  it('rechazo de hora inválida, desplazada o con milisegundos', () => {
    for (const s of ['24:00', '09:60', '09:00:60', '9:00', '09:00:00Z', '09:00-05:00']) {
      expect(() => localTimeToPrisma(s)).toThrow(RangeError);
    }
    expect(() => prismaToLocalTime(new Date('2026-12-17T09:00:00Z'))).toThrow(RangeError);
    expect(() => prismaToLocalTime(new Date('1970-01-01T09:00:00.001Z'))).toThrow(RangeError);
  });

  it('rechazo de instante al convertir fecha civil', () => {
    expect(() => prismaToCivilDate(new Date('2026-12-17T05:00:00Z'))).toThrow(RangeError);
    expect(() => prismaToCivilDate(new Date(NaN))).toThrow(RangeError);
  });

  it('independencia de zona horaria del proceso', () => {
    const previous = process.env['TZ'];
    try {
      for (const zone of ['UTC', 'America/Bogota', 'Asia/Tokyo']) {
        process.env['TZ'] = zone;
        expect(prismaToCivilDate(civilDateToPrisma('2026-12-17'))).toBe('2026-12-17');
        expect(prismaToLocalTime(localTimeToPrisma('09:00'))).toBe('09:00:00');
      }
    } finally {
      if (previous === undefined) delete process.env['TZ'];
      else process.env['TZ'] = previous;
    }
  });
});
