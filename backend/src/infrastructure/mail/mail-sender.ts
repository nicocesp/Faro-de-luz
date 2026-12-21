/** Mensaje transaccional ya renderizado (texto y HTML). */
export interface MailMessage {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
  /** Clave para que el proveedor no duplique un mismo envío (p. ej. id del token). */
  readonly idempotencyKey: string;
}

/** Fallo controlado de entrega: el caso de uso decide 503 o 202 sin detalles. */
export class MailDeliveryError extends Error {
  constructor(reason: string, options?: ErrorOptions) {
    super(`No se pudo entregar el correo: ${reason}`, options);
    this.name = 'MailDeliveryError';
  }
}

/**
 * Frontera de correo (DIP + Adapter). Los casos de uso de invitación y
 * recuperación dependen solo de esta abstracción; cambiar de proveedor es
 * añadir otro adaptador sin tocarlos (OCP).
 */
export abstract class MailSender {
  /** Resuelve si el proveedor aceptó el mensaje; si no, lanza MailDeliveryError. */
  abstract send(message: MailMessage): Promise<void>;
}
