import { MailDeliveryError, type MailMessage, MailSender } from './mail-sender.js';

const RESEND_ENDPOINT = 'https://api.resend.com/emails';

export interface ResendOptions {
  readonly apiKey: string;
  readonly from: string;
  readonly timeoutMs: number;
  /** Inyectable en pruebas; por defecto el fetch global de Node 22. */
  readonly fetch?: typeof fetch;
}

/**
 * Adaptador de la API REST de Resend (POST /emails, Bearer, JSON; cabecera
 * Idempotency-Key opcional). Propuesta de proveedor, no contratada: sin clave
 * real en el repositorio. Nunca incluye la clave ni el cuerpo en los errores.
 */
export class ResendMailSender extends MailSender {
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: ResendOptions) {
    super();
    this.fetchImpl = options.fetch ?? fetch;
  }

  async send(message: MailMessage): Promise<void> {
    let response: Response;
    try {
      response = await this.fetchImpl(RESEND_ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.options.apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': message.idempotencyKey,
        },
        body: JSON.stringify({
          from: this.options.from,
          to: [message.to],
          subject: message.subject,
          text: message.text,
          html: message.html,
        }),
        signal: AbortSignal.timeout(this.options.timeoutMs),
        redirect: 'error',
      });
    } catch (error) {
      const reason =
        error instanceof Error && error.name === 'TimeoutError' ? 'tiempo agotado' : 'error de red';
      throw new MailDeliveryError(reason);
    }
    // Se descarta el cuerpo: puede repetir datos del mensaje.
    await response.body?.cancel();
    if (!response.ok) throw new MailDeliveryError(`respuesta HTTP ${String(response.status)}`);
  }
}
