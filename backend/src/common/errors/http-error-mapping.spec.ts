import { defaultErrorFor } from './http-error-mapping.js';

describe('defaultErrorFor', () => {
  it.each([
    [400, 'INVALID_REQUEST'],
    [401, 'UNAUTHENTICATED'],
    [403, 'FORBIDDEN'],
    [404, 'NOT_FOUND'],
    [413, 'PAYLOAD_TOO_LARGE'],
    [415, 'UNSUPPORTED_MEDIA_TYPE'],
    [429, 'RATE_LIMITED'],
    [503, 'EXTERNAL_SERVICE_UNAVAILABLE'],
    [500, 'INTERNAL_ERROR'],
  ])('asigna a %i el código %s del catálogo DOC-15', (status, code) => {
    expect(defaultErrorFor(status).code).toBe(code);
  });

  it('usa códigos genéricos para estados sin entrada propia', () => {
    expect(defaultErrorFor(405).code).toBe('INVALID_REQUEST');
    expect(defaultErrorFor(504).code).toBe('INTERNAL_ERROR');
  });
});
