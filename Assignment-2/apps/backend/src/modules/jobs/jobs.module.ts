import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connection: { url: config.getOrThrow<string>('REDIS_URL'), maxRetriesPerRequest: null },
        defaultJobOptions: { attempts: 5, backoff: { type: 'exponential', delay: 1_000 }, removeOnComplete: { age: 86_400, count: 1_000 }, removeOnFail: { age: 604_800 } },
      }),
    }),
    BullModule.registerQueue(
      { name: 'emails' },
      { name: 'appointment-reminder-emails' },
      { name: 'appointment-reminder-sms' },
      { name: 'lab-report-notification-emails' },
      { name: 'lab-report-notification-sms' },
      { name: 'pharmacy-expiry' },
      { name: 'notification-emails' },
      { name: 'notification-sms' },
      { name: 'notification-in-app' },
    ),
  ],
  exports: [BullModule],
})
export class JobsModule {}
