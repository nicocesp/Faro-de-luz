import type { IncomingMessage } from 'node:http';
import { generateRequestId } from './request-id.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function requestWith(headers: IncomingMessage['headers']): Pick<IncomingMessage, 'headers'> {
  return { headers };
}

describe('generateRequestId', () => {
  it('genera un UUID cuando no llega identificador', () => {
    expect(generateRequestId(requestWith({}))).toMatch(UUID);
  });

  it('genera identificadores distintos', () => {
    expect(generateRequestId(requestWith({}))).not.toBe(generateRequestId(requestWith({})));
  });

  it('reutiliza un identificador entrante seguro', () => {
    expect(generateRequestId(requestWith({ 'x-request-id': 'proxy-abc_123.45' }))).toBe(
      'proxy-abc_123.45',
    );
  });

  it.each([
    ['caracteres de control', 'abc\ndef-ghi'],
    ['inyección en registros', '"><script>x'],
    ['demasiado corto', 'abc'],
    ['demasiado largo', 'a'.repeat(101)],
  ])('descarta un identificador entrante con %s', (_case, value) => {
    expect(generateRequestId(requestWith({ 'x-request-id': value }))).toMatch(UUID);
  });
});
