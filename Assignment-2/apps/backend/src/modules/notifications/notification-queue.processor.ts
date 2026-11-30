import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { DeliveryStatus, NotificationChannel, NotificationEventType } from '@prisma/client';
import { Job } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service';
import { EmailProvider, SmsProvider } from './notification.providers';
import { NotificationGateway } from './notification.gateway';

export interface NotificationQueueJob {
  hospitalId: string;
  deliveryId: string;
}

const SUBJECTS: Partial<Record<NotificationEventType, string>> = {
  APPOINTMENT_CONFIRMED: 'Appointment confirmed',
  APPOINTMENT_CANCELLED: 'Appointment cancelled',
  APPOINTMENT_REMINDER_24H: 'Appointment reminder',
  APPOINTMENT_REMINDER_1H: 'Appointment reminder',
  LAB_RESULT_APPROVED: 'Laboratory report approved',
  PRESCRIPTION_READY: 'Prescription ready',
  INVOICE_GENERATED: 'Invoice generated',
  PAYMENT_RECEIVED: 'Payment received',
  LOW_STOCK: 'Low stock alert',
  EMERGENCY_APPOINTMENT: 'Emergency appointment',
};

@Injectable()
export class NotificationQueueService {
  private readonly logger = new Logger(NotificationQueueService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly emailProvider: EmailProvider,
    private readonly smsProvider: SmsProvider,
    private readonly gateway: NotificationGateway,
  ) {}

  async deliver(job: Job<NotificationQueueJob>, channel: NotificationChannel): Promise<void> {
    const claimed = await this.prisma.withWriteContext({ systemJob: true, hospitalId: job.data.hospitalId }, async (tx) => {
      const delivery = await tx.notificationDelivery.findFirst({
        where: { id: job.data.deliveryId, hospitalId: job.data.hospitalId, channel, status: DeliveryStatus.QUEUED },
        include: { notification: { include: { recipient: { select: { email: true, phone: true, phoneVerifiedAt: true } } } } },
      });
      if (!delivery) return null;
      const claimedAt = new Date();
      const claim = await tx.notificationDelivery.updateMany({
        where: { id: delivery.id, hospitalId: job.data.hospitalId, status: DeliveryStatus.QUEUED },
        data: { status: DeliveryStatus.PROCESSING, queuedAt: claimedAt, attemptCount: { increment: 1 } },
      });
      if (claim.count !== 1) return null;
      const failClaim = async (code: string): Promise<null> => {
        await tx.notificationDelivery.updateMany({
          where: { id: delivery.id, hospitalId: job.data.hospitalId, status: DeliveryStatus.PROCESSING },
          data: { status: DeliveryStatus.FAILED, failedAt: new Date(), sanitizedErrorCode: code },
        });
        return null;
      };
      if (delivery.expiresAt <= claimedAt) return failClaim('DELIVERY_EXPIRED');
      const preference = await tx.notificationPreference.findFirst({
        where: { hospitalId: job.data.hospitalId, userId: delivery.notification.recipientUserId, channel },
        select: { enabled: true },
      });
      if (preference && !preference.enabled) return failClaim('CHANNEL_DISABLED');
      const recipient = channel === NotificationChannel.IN_APP
        ? delivery.notification.recipientUserId
        : channel === NotificationChannel.EMAIL
        ? delivery.notification.recipient.email
        : delivery.notification.recipient.phoneVerifiedAt ? delivery.notification.recipient.phone : null;
      if (!recipient) return failClaim('RECIPIENT_UNAVAILABLE');
      return {
        deliveryId: delivery.id,
        recipient,
        recipientUserId: delivery.notification.recipientUserId,
        eventType: delivery.notification.eventType,
        notificationId: delivery.notification.id,
        createdAt: delivery.notification.createdAt,
      };
    });
    if (!claimed) return;

    try {
      const subject = SUBJECTS[claimed.eventType] ?? 'MedCore notification';
      const text = `${subject}. Sign in to MedCore to view details.`;
      const result = channel === NotificationChannel.IN_APP
        ? (this.gateway.emitToUser(job.data.hospitalId, claimed.recipientUserId, {
          id: claimed.notificationId,
          eventType: claimed.eventType,
          createdAt: claimed.createdAt,
        }), {})
        : channel === NotificationChannel.EMAIL
          ? await this.emailProvider.send(claimed.recipient, subject, text)
          : await this.smsProvider.send(claimed.recipient, text);
      const sent = await this.prisma.withWriteContext({ systemJob: true, hospitalId: job.data.hospitalId }, (tx) =>
        tx.notificationDelivery.updateMany({
          where: { id: claimed.deliveryId, status: DeliveryStatus.PROCESSING },
          data: { status: DeliveryStatus.SENT, sentAt: new Date(), providerMessageId: result.providerMessageId ?? null },
        }),
      );
      if (sent.count !== 1) throw new Error('Notification delivery was not PROCESSING when provider accepted it');
    } catch (error) {
      const maximumAttempts = Number(job.opts.attempts ?? 5);
      const persistedAttempt = await this.prisma.withWriteContext(
        { systemJob: true, hospitalId: job.data.hospitalId },
        (tx) => tx.notificationDelivery.findFirst({
          where: { id: claimed.deliveryId, hospitalId: job.data.hospitalId },
          select: { attemptCount: true },
        }),
      );
      const attemptCount = Math.max(job.attemptsMade + 1, persistedAttempt?.attemptCount ?? 0);
      const finalAttempt = attemptCount >= maximumAttempts;
      await this.prisma.withWriteContext({ systemJob: true, hospitalId: job.data.hospitalId }, (tx) =>
        tx.notificationDelivery.updateMany({
          where: { id: claimed.deliveryId, status: DeliveryStatus.PROCESSING },
          data: finalAttempt
            ? { status: DeliveryStatus.FAILED, failedAt: new Date(), sanitizedErrorCode: 'PROVIDER_FAILURE' }
            : { status: DeliveryStatus.QUEUED, queuedAt: new Date(), failedAt: new Date(), sanitizedErrorCode: 'PROVIDER_FAILURE' },
        }),
      );
      throw error;
    }
  }

  logFailure(job: Job<NotificationQueueJob> | undefined, error: Error): void {
    this.logger.warn(`Notification delivery ${job?.id ?? 'unknown'} failed: ${error.name}`);
  }
}

@Processor('notification-emails', { concurrency: 5 })
export class NotificationEmailProcessor extends WorkerHost {
  constructor(private readonly service: NotificationQueueService) { super(); }
  process(job: Job<NotificationQueueJob>): Promise<void> { return this.service.deliver(job, NotificationChannel.EMAIL); }
  @OnWorkerEvent('failed')
  onFailed(job: Job<NotificationQueueJob> | undefined, error: Error): void { this.service.logFailure(job, error); }
}

@Processor('notification-sms', { concurrency: 5 })
export class NotificationSmsProcessor extends WorkerHost {
  constructor(private readonly service: NotificationQueueService) { super(); }
  process(job: Job<NotificationQueueJob>): Promise<void> { return this.service.deliver(job, NotificationChannel.SMS); }
  @OnWorkerEvent('failed')
  onFailed(job: Job<NotificationQueueJob> | undefined, error: Error): void { this.service.logFailure(job, error); }
}

@Processor('notification-in-app', { concurrency: 10 })
export class NotificationInAppProcessor extends WorkerHost {
  constructor(private readonly service: NotificationQueueService) { super(); }
  process(job: Job<NotificationQueueJob>): Promise<void> { return this.service.deliver(job, NotificationChannel.IN_APP); }
  @OnWorkerEvent('failed')
  onFailed(job: Job<NotificationQueueJob> | undefined, error: Error): void { this.service.logFailure(job, error); }
}
