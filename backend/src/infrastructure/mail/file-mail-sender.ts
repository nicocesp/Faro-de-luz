import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MailDeliveryError, type MailMessage, MailSender } from './mail-sender.js';

/**
 * Buzón local para desarrollo: escribe cada mensaje como JSON en un directorio
 * ignorado por Git, en lugar de enviarlo. La configuración lo prohíbe en
 * producción. Permite recorrer invitación y recuperación sin proveedor real.
 */
export class FileMailSender extends MailSender {
  constructor(
    private readonly directory: string,
    private readonly from: string,
  ) {
    super();
  }

  async send(message: MailMessage): Promise<void> {
    const name = `${new Date().toISOString().replace(/[:.]/g, '-')}-${message.idempotencyKey.replace(/[^A-Za-z0-9-]/g, '_')}.json`;
    try {
      await mkdir(this.directory, { recursive: true, mode: 0o700 });
      await writeFile(
        join(this.directory, name),
        JSON.stringify({ from: this.from, ...message }, null, 2),
        {
          mode: 0o600,
        },
      );
    } catch (error) {
      throw new MailDeliveryError('no se pudo escribir en el buzón local', { cause: error });
    }
  }
}
