import { characterCount, passwordLength } from './validators';

describe('validadores de formularios', () => {
  it('cuenta caracteres como el backend (puntos de código, sin recortar)', () => {
    expect(characterCount('ñandú')).toBe(5);
    expect(characterCount('🙂🙂')).toBe(2);
    expect(characterCount('  a  ')).toBe(5);
    const validate = passwordLength(12, 128);
    const control = (value: string) => ({ value }) as never;
    expect(validate(control('a'.repeat(11)))).not.toBeNull();
    expect(validate(control('🙂'.repeat(12)))).toBeNull();
    expect(validate(control('a'.repeat(129)))).not.toBeNull();
  });
});
