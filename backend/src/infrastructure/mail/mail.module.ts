import { Module } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../config/app-config.js';
import { FileMailSender } from './file-mail-sender.js';
import { MailSender } from './mail-sender.js';
import { ResendMailSender } from './resend-mail-sender.js';

/** Elige el adaptador según MAIL_TRANSPORT (resend en producción). */
@Module({
  providers: [
    {
      provide: MailSender,
      useFactory: ({ mail }: AppConfig): MailSender =>
        mail.transport === 'resend'
          ? new ResendMailSender({
              apiKey: mail.resendApiKey,
              from: mail.from,
              timeoutMs: mail.timeoutMs,
            })
          : new FileMailSender(mail.directory, mail.from),
      inject: [APP_CONFIG],
    },
  ],
  exports: [MailSender],
})
export class MailModule {}
