import { Module } from '@nestjs/common';
import { JobsModule } from '../jobs/jobs.module';
import { AuthModule } from '../auth/auth.module';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { EmailProvider, SmtpEmailProvider, SmsProvider, TwilioSmsProvider } from './notification.providers';
import { NotificationDispatcher } from './notification-dispatcher';
import { NotificationEmailProcessor, NotificationInAppProcessor, NotificationQueueService, NotificationSmsProcessor } from './notification-queue.processor';
import { NotificationGateway } from './notification.gateway';
import { EmailModule } from '../email/email.module';

@Module({
  imports: [AuthModule, JobsModule, EmailModule],
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    NotificationDispatcher,
    NotificationQueueService,
    NotificationEmailProcessor,
    NotificationSmsProcessor,
    NotificationInAppProcessor,
    NotificationGateway,
    SmtpEmailProvider,
    TwilioSmsProvider,
    { provide: EmailProvider, useExisting: SmtpEmailProvider },
    { provide: SmsProvider, useExisting: TwilioSmsProvider },
  ],
  exports: [NotificationsService, EmailProvider, SmsProvider],
})
export class NotificationsModule {}
