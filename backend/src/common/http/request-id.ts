import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

export const REQUEST_ID_HEADER = 'x-request-id';

/** Solo se acepta un identificador entrante corto y sin caracteres de control. */
const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{8,100}$/;

/**
 * Genera el identificador de cada solicitud. Reutiliza el que envíe un proxy
 * de confianza si es seguro; si no, crea un UUID. Se usa como `genReqId` de
 * Fastify, por lo que queda en `request.id`, en los registros y en los errores.
 */
export function generateRequestId(request: Pick<IncomingMessage, 'headers'>): string {
  const incoming = request.headers[REQUEST_ID_HEADER];
  return typeof incoming === 'string' && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();
}
