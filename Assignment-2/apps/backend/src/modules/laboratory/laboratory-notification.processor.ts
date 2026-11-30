import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { DeliveryStatus, NotificationChannel, NotificationEventType } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { Job } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service';
import { EmailProvider, SmsProvider } from '../notifications/notification.providers';

export interface LabReportNotificationJob {
  hospitalId: string;
  deliveryId: string;
}

interface ClaimedDelivery {
  hospitalId: string;
  deliveryId: string;
  channel: NotificationChannel;
  recipient: string;
}

@Injectable()
export class LaboratoryNotificationDeliveryService {
  private readonly logger = new Logger(LaboratoryNotificationDeliveryService.name);

  constructor(private readonly prisma: PrismaService, private readonly emailProvider: EmailProvider, private readonly smsProvider: SmsProvider) {}

  async deliver(job: Job<LabReportNotificationJob>, channel: NotificationChannel): Promise<void> {
    const delivery = await this.claim(job.data, channel);
    if (!delivery) return;
    try {
      const providerResult = channel === NotificationChannel.EMAIL
        ? await this.emailProvider.send(delivery.recipient, 'Laboratory report approved', 'A laboratory report is ready. Sign in to MedCore to view it.')
        : await this.smsProvider.send(delivery.recipient, 'A laboratory report is ready. Sign in to MedCore to view it.');
      const sent = await this.prisma.withWriteContext({ systemJob: true, hospitalId: delivery.hospitalId }, (tx) =>
        tx.notificationDelivery.updateMany({
          where: { hospitalId: delivery.hospitalId, id: delivery.deliveryId, status: DeliveryStatus.PROCESSING },
          data: { status: DeliveryStatus.SENT, sentAt: new Date(), providerMessageId: providerResult.providerMessageId ?? null },
        }),
      );
      if (sent.count !== 1) throw new Error('Laboratory notification delivery was not processing when provider accepted it');
    } catch (error) {
      const attempts = Number(job.opts.attempts ?? 1);
      if (job.attemptsMade + 1 >= attempts) await this.fail(delivery, 'PROVIDER_FAILURE');
      else await this.prisma.withWriteContext({ systemJob: true, hospitalId: delivery.hospitalId }, (tx) =>
        tx.notificationDelivery.updateMany({
          where: { hospitalId: delivery.hospitalId, id: delivery.deliveryId, status: DeliveryStatus.PROCESSING },
          data: { status: DeliveryStatus.QUEUED, queuedAt: new Date(), failedAt: new Date(), sanitizedErrorCode: 'PROVIDER_FAILURE' },
        }),
      );
      throw error;
    }
  }

  private claim(job: LabReportNotificationJob, channel: NotificationChannel): Promise<ClaimedDelivery | null> {
    return this.prisma.withWriteContext({ systemJob: true, hospitalId: job.hospitalId }, async (tx) => {
      const delivery = await tx.notificationDelivery.findFirst({
        where: { hospitalId: job.hospitalId, id: job.deliveryId },
        include: {
          notification: {
            include: {
              recipient: { select: { email: true, phone: true, phoneVerifiedAt: true } },
              labResult: { select: { id: true, status: true, orderTestId: true } },
            },
          },
        },
      });
      if (!delivery || delivery.channel !== channel || delivery.status !== DeliveryStatus.QUEUED) return null;
      if (delivery.expiresAt <= new Date() || delivery.notification.eventType !== NotificationEventType.LAB_RESULT_APPROVED) {
        await this.markFailed(tx, job.hospitalId, delivery.id, 'DELIVERY_EXPIRED');
        return null;
      }

      const result = delivery.notification.labResult;
      if (!result || result.status !== 'APPROVED') {
        await this.markFailed(tx, job.hospitalId, delivery.id, 'REPORT_NOT_APPROVED');
        return null;
      }
      const latest = await tx.labResult.findFirst({
        where: { orderTestId: result.orderTestId },
        orderBy: { revision: 'desc' },
        select: { id: true, status: true },
      });
      if (latest?.id !== result.id || latest.status !== 'APPROVED') {
        await this.markFailed(tx, job.hospitalId, delivery.id, 'REPORT_SUPERSEDED');
        return null;
      }
      const preference = await tx.notificationPreference.findFirst({
        where: { hospitalId: job.hospitalId, userId: delivery.notification.recipientUserId, channel },
        select: { enabled: true },
      });
      if (preference && !preference.enabled) {
        await this.markFailed(tx, job.hospitalId, delivery.id, 'CHANNEL_DISABLED');
        return null;
      }
      const recipient = channel === NotificationChannel.EMAIL
        ? delivery.notification.recipient.email
        : delivery.notification.recipient.phoneVerifiedAt ? delivery.notification.recipient.phone : null;
      if (!recipient) {
        await this.markFailed(tx, job.hospitalId, delivery.id, 'RECIPIENT_UNAVAILABLE');
        return null;
      }
      const attempt = await tx.notificationDelivery.updateMany({
        where: { hospitalId: job.hospitalId, id: delivery.id, status: DeliveryStatus.QUEUED },
        data: { status: DeliveryStatus.PROCESSING, queuedAt: new Date(), attemptCount: { increment: 1 } },
      });
      if (attempt.count !== 1) return null;
      return { hospitalId: job.hospitalId, deliveryId: delivery.id, channel, recipient };
    });
  }

  private async markFailed(tx: Prisma.TransactionClient, hospitalId: string, id: string, code: string): Promise<void> {
    const attempt = await tx.notificationDelivery.updateMany({
      where: { hospitalId, id, status: DeliveryStatus.QUEUED },
      data: { attemptCount: { increment: 1 } },
    });
    if (attempt.count !== 1) return;
    await tx.notificationDelivery.updateMany({
      where: { hospitalId, id, status: DeliveryStatus.QUEUED },
      data: { status: DeliveryStatus.FAILED, failedAt: new Date(), sanitizedErrorCode: code },
    });
  }

  private fail(delivery: ClaimedDelivery, code: string): Promise<unknown> {
    return this.prisma.withWriteContext({ systemJob: true, hospitalId: delivery.hospitalId }, (tx) =>
      tx.notificationDelivery.updateMany({
        where: { hospitalId: delivery.hospitalId, id: delivery.deliveryId, status: DeliveryStatus.PROCESSING },
        data: { status: DeliveryStatus.FAILED, failedAt: new Date(), sanitizedErrorCode: code },
      }),
    );
  }

  logFailure(job: Job<LabReportNotificationJob> | undefined, error: Error): void {
    this.logger.warn(`Laboratory notification ${job?.id ?? 'unknown'} failed: ${error.name}`);
  }
}

@Processor('lab-report-notification-emails', { concurrency: 5 })
export class LaboratoryNotificationEmailProcessor extends WorkerHost {
  constructor(private readonly delivery: LaboratoryNotificationDeliveryService) { super(); }

  process(job: Job<LabReportNotificationJob>): Promise<void> {
    return this.delivery.deliver(job, NotificationChannel.EMAIL);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<LabReportNotificationJob> | undefined, error: Error): void {
    this.delivery.logFailure(job, error);
  }
}

@Processor('lab-report-notification-sms', { concurrency: 5 })
export class LaboratoryNotificationSmsProcessor extends WorkerHost {
  constructor(private readonly delivery: LaboratoryNotificationDeliveryService) { super(); }

  process(job: Job<LabReportNotificationJob>): Promise<void> {
    return this.delivery.deliver(job, NotificationChannel.SMS);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<LabReportNotificationJob> | undefined, error: Error): void {
    this.delivery.logFailure(job, error);
  }
}
