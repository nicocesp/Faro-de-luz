import { ErrorCode } from './api-error.js';

interface DefaultError {
  readonly code: ErrorCode;
  readonly message: string;
}

const GENERIC_CLIENT_ERROR: DefaultError = {
  code: ErrorCode.INVALID_REQUEST,
  message: 'La solicitud no es válida.',
};
const GENERIC_SERVER_ERROR: DefaultError = {
  code: ErrorCode.INTERNAL_ERROR,
  message: 'Ocurrió un error inesperado.',
};

const DEFAULTS: Readonly<Partial<Record<number, DefaultError>>> = {
  400: GENERIC_CLIENT_ERROR,
  401: { code: ErrorCode.UNAUTHENTICATED, message: 'Debes iniciar sesión.' },
  403: { code: ErrorCode.FORBIDDEN, message: 'No tienes permiso para esta acción.' },
  404: { code: ErrorCode.NOT_FOUND, message: 'El recurso no existe.' },
  413: { code: ErrorCode.PAYLOAD_TOO_LARGE, message: 'La solicitud supera el tamaño permitido.' },
  415: { code: ErrorCode.UNSUPPORTED_MEDIA_TYPE, message: 'El formato enviado no es compatible.' },
  429: { code: ErrorCode.RATE_LIMITED, message: 'Demasiadas solicitudes. Intenta más tarde.' },
  502: {
    code: ErrorCode.EXTERNAL_SERVICE_UNAVAILABLE,
    message: 'Un servicio externo no está disponible.',
  },
  503: {
    code: ErrorCode.EXTERNAL_SERVICE_UNAVAILABLE,
    message: 'El servicio no está disponible temporalmente.',
  },
};

/** Código y mensaje genéricos del catálogo para un estado HTTP. */
export function defaultErrorFor(status: number): DefaultError {
  return DEFAULTS[status] ?? (status < 500 ? GENERIC_CLIENT_ERROR : GENERIC_SERVER_ERROR);
}
