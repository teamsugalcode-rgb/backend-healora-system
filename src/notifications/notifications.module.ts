import { Global, Module } from '@nestjs/common';
import { NotificationsService } from './notifications.service';
import { NotificationsController } from './notifications.controller';
import { MailService } from './mail.service';
import { SmsService } from './sms.service';

@Global()
@Module({
  controllers: [NotificationsController],
  providers: [NotificationsService, MailService, SmsService],
  exports: [NotificationsService, MailService, SmsService],
})
export class NotificationsModule {}
