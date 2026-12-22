import { ApiException, ErrorCode } from '../../common/errors/api-error.js';

export function duplicateEmail(): ApiException {
  return new ApiException(409, ErrorCode.DUPLICATE_EMAIL, 'Ya existe una cuenta con ese correo.');
}

export function notFound(): ApiException {
  return new ApiException(404, ErrorCode.NOT_FOUND, 'El colaborador no existe.');
}
