import { OnModuleDestroy, OnModuleInit, Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { DeliveryStatus, NotificationChannel, NotificationEventType } from '@prisma/client';
import { Queue } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service';
import { LabReportNotificationJob } from './laboratory-notification.processor';

const DISPATCH_INTERVAL_MS = 5_000;
const DISPATCH_BATCH_SIZE = 100;

@Injectable()
export class LaboratoryNotificationDispatcher implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LaboratoryNotificationDispatcher.name);
  private timer?: NodeJS.Timeout;
  private dispatching?: Promise<void>;

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue('lab-report-notification-emails') private readonly emailQueue: Queue<LabReportNotificationJob>,
    @InjectQueue('lab-report-notification-sms') private readonly smsQueue: Queue<LabReportNotificationJob>,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => { void this.dispatchPending(); }, DISPATCH_INTERVAL_MS);
    this.timer.unref();
    void this.dispatchPending();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  dispatchPending(): Promise<void> {
    if (this.dispatching) return this.dispatching;
    this.dispatching = this.scanPending().finally(() => { this.dispatching = undefined; });
    return this.dispatching;
  }

  private async scanPending(): Promise<void> {
    try {
      const hospitals = await this.prisma.withWriteContext({ systemJob: true }, (tx) => tx.hospital.findMany({
        where: { isPlatformTenant: false },
        select: { id: true },
      }));
      const staleProcessingBefore = new Date(Date.now() - 2 * 60_000);
      for (const hospital of hospitals) {
        await this.prisma.withWriteContext({ systemJob: true, hospitalId: hospital.id }, async (tx) => {
          const stale = await tx.notificationDelivery.findMany({
            where: {
              hospitalId: hospital.id,
              status: DeliveryStatus.PROCESSING,
              queuedAt: { lte: staleProcessingBefore },
              channel: { in: [NotificationChannel.EMAIL, NotificationChannel.SMS] },
              notification: { eventType: NotificationEventType.LAB_RESULT_APPROVED },
            },
            select: { id: true, queuedAt: true },
            take: DISPATCH_BATCH_SIZE,
          });
          for (const row of stale) {
            await tx.notificationDelivery.updateMany({
              where: { hospitalId: hospital.id, id: row.id, status: DeliveryStatus.PROCESSING, queuedAt: row.queuedAt },
              data: { status: DeliveryStatus.QUEUED, queuedAt: new Date(), failedAt: new Date(), sanitizedErrorCode: 'WORKER_RECOVERY' },
            });
          }
          const deliveries = await tx.notificationDelivery.findMany({
            where: {
              hospitalId: hospital.id,
              status: DeliveryStatus.QUEUED,
              channel: { in: [NotificationChannel.EMAIL, NotificationChannel.SMS] },
              notification: { eventType: NotificationEventType.LAB_RESULT_APPROVED },
            },
            select: { id: true, channel: true },
            orderBy: [{ queuedAt: 'asc' }, { id: 'asc' }],
            take: DISPATCH_BATCH_SIZE,
          });
          for (const delivery of deliveries) {
            const queue = delivery.channel === NotificationChannel.EMAIL ? this.emailQueue : this.smsQueue;
            const job = await queue.getJob(delivery.id);
            const state = await this.getJobState(job);
            if (state === 'active' || state === 'waiting' || state === 'delayed' || state === 'waiting-children' || state === 'prioritized') continue;
            if (job) await job.remove();
            await queue.add('lab-report-approved', { hospitalId: hospital.id, deliveryId: delivery.id }, {
              jobId: delivery.id,
              attempts: 5,
              backoff: { type: 'exponential', delay: 1_000 },
            });
          }
        });
      }
    } catch (error) {
      this.logger.error(`Laboratory notification dispatch failed: ${error instanceof Error ? error.name : 'unknown error'}`);
    }
  }

  private async getJobState(job: import('bullmq').Job | undefined): Promise<string | null> {
    if (!job) return null;
    try {
      return await job.getState();
    } catch (error) {
      if (error instanceof Error && /job.*not.*found/i.test(error.message)) return null;
      throw error;
    }
  }
}
