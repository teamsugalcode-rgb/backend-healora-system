import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * Sends SMS through a local provider. Supported: "semaphore" (semaphore.co).
 * Without SMS_PROVIDER it logs the message instead (local development).
 */
@Injectable()
export class SmsService {
  private readonly logger = new Logger('SMS');

  constructor(private config: ConfigService) {}

  async send(mobile: string, message: string): Promise<void> {
    const provider = this.config.get<string>('sms.provider');
    const apiKey = this.config.get<string>('sms.apiKey');

    if (provider === 'semaphore' && apiKey) {
      const body = new URLSearchParams({
        apikey: apiKey,
        number: mobile,
        message,
        sendername: this.config.get<string>('sms.senderName') || 'HEALORA',
      });
      const res = await fetch('https://api.semaphore.co/api/v4/messages', { method: 'POST', body });
      if (!res.ok) throw new Error(`SMS provider responded ${res.status}`);
      return;
    }

    this.logger.log(`[DEV SMS] to=${mobile} | ${message}`);
  }
}
