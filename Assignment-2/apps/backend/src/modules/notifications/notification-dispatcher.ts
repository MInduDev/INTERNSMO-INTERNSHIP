import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DeliveryStatus, NotificationChannel, NotificationEventType } from '@prisma/client';
import { Queue } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationQueueJob } from './notification-queue.processor';

@Injectable()
export class NotificationDispatcher implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private dispatching?: Promise<void>;
  private readonly logger = new Logger(NotificationDispatcher.name);
  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue('notification-emails') private readonly emailQueue: Queue<NotificationQueueJob>,
    @InjectQueue('notification-sms') private readonly smsQueue: Queue<NotificationQueueJob>,
    @InjectQueue('notification-in-app') private readonly inAppQueue: Queue<NotificationQueueJob>,
  ) {}
  onModuleInit(): void {
    this.timer = setInterval(() => { void this.dispatchPending(); }, 5_000);
    this.timer.unref();
    void this.dispatchPending();
  }
  onModuleDestroy(): void { if (this.timer) clearInterval(this.timer); }
  dispatchPending(): Promise<void> {
    if (this.dispatching) return this.dispatching;
    this.dispatching = this.scan().finally(() => { this.dispatching = undefined; });
    return this.dispatching;
  }
  private async scan(): Promise<void> {
    try {
      const staleProcessingBefore = new Date(Date.now() - 2 * 60_000);
      const hospitals = await this.prisma.withWriteContext({ systemJob: true }, (tx) =>
        tx.hospital.findMany({
          where: {
            isPlatformTenant: false,
            notifications: { some: { deliveries: { some: { status: { in: [DeliveryStatus.QUEUED, DeliveryStatus.PROCESSING] } } } } },
          },
          select: { id: true },
        }),
      );
      for (const hospital of hospitals) {
        await this.prisma.withWriteContext({ systemJob: true, hospitalId: hospital.id }, async (tx) => {
          const deliveries = await tx.notificationDelivery.findMany({
            where: {
              hospitalId: hospital.id,
              OR: [
                { status: DeliveryStatus.QUEUED },
                { status: DeliveryStatus.PROCESSING, queuedAt: { lte: staleProcessingBefore } },
              ],
              AND: [{
                OR: [
                  { channel: NotificationChannel.IN_APP },
                  {
                    channel: { in: [NotificationChannel.EMAIL, NotificationChannel.SMS] },
                    notification: {
                      eventType: { notIn: [
                        NotificationEventType.APPOINTMENT_REMINDER_24H,
                        NotificationEventType.APPOINTMENT_REMINDER_1H,
                        NotificationEventType.LAB_RESULT_APPROVED,
                      ] },
                    },
                  },
                ],
              }],
            },
            select: { id: true, channel: true, status: true },
            take: 100,
          });
          for (const delivery of deliveries) {
            const queue = delivery.channel === NotificationChannel.IN_APP
              ? this.inAppQueue
              : delivery.channel === NotificationChannel.EMAIL ? this.emailQueue : this.smsQueue;
            const existing = await queue.getJob(delivery.id);
            const state = existing ? await existing.getState() : null;
            if (state === 'active') continue;
            if (delivery.status === DeliveryStatus.PROCESSING) {
              const recovered = await tx.notificationDelivery.updateMany({
                where: {
                  hospitalId: hospital.id,
                  id: delivery.id,
                  status: DeliveryStatus.PROCESSING,
                  queuedAt: { lte: staleProcessingBefore },
                },
                data: {
                  status: DeliveryStatus.QUEUED,
                  queuedAt: new Date(Date.now() + 1),
                  failedAt: new Date(),
                  sanitizedErrorCode: 'WORKER_RECOVERY',
                },
              });
              if (recovered.count !== 1) continue;
              if (state === 'waiting' || state === 'delayed' || state === 'waiting-children' || state === 'prioritized') continue;
            }
            if (existing) {
              if (['waiting', 'delayed', 'waiting-children', 'prioritized'].includes(state ?? '')) continue;
              await existing.remove();
            }
            await queue.add('send-notification', { hospitalId: hospital.id, deliveryId: delivery.id }, {
              jobId: delivery.id,
              attempts: 5,
              backoff: { type: 'exponential', delay: 1_000 },
            });
          }
        });
      }
    } catch (error) {
      this.logger.error(`Notification dispatch failed: ${error instanceof Error ? error.name : 'unknown error'}`);
    }
  }
}
