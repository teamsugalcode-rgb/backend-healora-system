import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer, { Transporter } from 'nodemailer';

/** Sends email through SMTP. Without SMTP_HOST it logs the message instead (local development). */
@Injectable()
export class MailService {
  private readonly logger = new Logger('Mail');
  private transporter: Transporter | null = null;

  constructor(private config: ConfigService) {
    const host = this.config.get<string>('mail.host');
    if (host) {
      this.transporter = nodemailer.createTransport({
        host,
        port: this.config.get<number>('mail.port'),
        secure: this.config.get<number>('mail.port') === 465,
        auth: this.config.get<string>('mail.user')
          ? { user: this.config.get<string>('mail.user'), pass: this.config.get<string>('mail.password') }
          : undefined,
      });
    }
  }

  async send(to: string, subject: string, text: string): Promise<void> {
    if (!this.transporter) {
      this.logger.log(`[DEV EMAIL] to=${to} | ${subject} | ${text}`);
      return;
    }
    await this.transporter.sendMail({ from: this.config.get<string>('mail.from'), to, subject, text });
  }
}
