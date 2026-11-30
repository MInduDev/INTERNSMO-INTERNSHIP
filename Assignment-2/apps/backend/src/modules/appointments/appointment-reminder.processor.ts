import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AppointmentReminderOutboxStatus,
  AppointmentStatus,
  DeliveryStatus,
  NotificationChannel,
  NotificationEventType,
  Prisma,
} from '@prisma/client';
import { Job } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { SmtpEmailService } from '../email/smtp-email.service';

const CLAIM_LEASE_MS = 120_000;

export interface AppointmentReminderJob {
  hospitalId: string;
  reminderId: string;
}

type ClaimedReminder = {
  hospitalId: string;
  outboxId: string;
  deliveryId: string;
  claimToken: string;
  channel: NotificationChannel;
  recipient: string;
  startAt: Date;
  timezone: string;
};

@Injectable()
export class AppointmentReminderDeliveryService {
  private readonly logger = new Logger(AppointmentReminderDeliveryService.name);

  constructor(private readonly prisma: PrismaService, private readonly config: ConfigService, private readonly email: SmtpEmailService) {}

  async deliver(job: Job<AppointmentReminderJob>, channel: NotificationChannel): Promise<void> {
    const claimed = await this.claim(job.data, channel);
    if (!claimed) return;

    try {
      if (channel === NotificationChannel.EMAIL) {
        await this.sendEmail(claimed.recipient, claimed.startAt, claimed.timezone);
      } else {
        await this.sendSms(claimed.recipient, claimed.startAt, claimed.timezone);
      }
    } catch (error) {
      const maximumAttempts = Number(job.opts.attempts ?? 1);
      const finalAttempt = job.attemptsMade + 1 >= maximumAttempts;
      if (finalAttempt) await this.fail(claimed, 'PROVIDER_FAILURE');
      else await this.releaseForRetry(claimed);
      throw error;
    }

    await this.complete(claimed);
  }

  private claim(job: AppointmentReminderJob, channel: NotificationChannel): Promise<ClaimedReminder | null> {
    const now = new Date();
    const claimToken = randomUUID();
    return this.prisma.withWriteContext({ systemJob: true, hospitalId: job.hospitalId }, async (tx) => {
      const outbox = await tx.appointmentReminderOutbox.findFirst({
        where: { hospitalId: job.hospitalId, id: job.reminderId },
        include: {
          notificationDelivery: {
            include: {
              notification: {
                include: {
                  appointment: true,
                  recipient: { select: { email: true, phone: true, phoneVerifiedAt: true } },
                },
              },
            },
          },
        },
      });
      if (!outbox || outbox.notificationDelivery.channel !== channel) return null;
      if (outbox.status === AppointmentReminderOutboxStatus.COMPLETED || outbox.status === AppointmentReminderOutboxStatus.FAILED) return null;
      if (outbox.dueAt > now) return null;

      const claimed = await tx.appointmentReminderOutbox.updateMany({
        where: {
          hospitalId: job.hospitalId,
          id: job.reminderId,
          dueAt: { lte: now },
          OR: [
            { status: AppointmentReminderOutboxStatus.PENDING },
            { status: AppointmentReminderOutboxStatus.CLAIMED, leaseUntil: { lte: now } },
          ],
        },
        data: {
          status: AppointmentReminderOutboxStatus.CLAIMED,
          claimToken,
          leaseUntil: new Date(now.getTime() + CLAIM_LEASE_MS),
          attemptCount: { increment: 1 },
        },
      });
      if (claimed.count !== 1) return null;

      const delivery = outbox.notificationDelivery;
      const notification = delivery.notification;
      const appointment = notification.appointment;
      const supportedEvent = notification.eventType === NotificationEventType.APPOINTMENT_REMINDER_24H
        || notification.eventType === NotificationEventType.APPOINTMENT_REMINDER_1H;
      if (delivery.status !== DeliveryStatus.QUEUED) {
        await this.finishExistingDelivery(tx, job.hospitalId, job.reminderId, claimToken, delivery.status);
        return null;
      }
      if (!supportedEvent || !appointment || appointment.deletedAt || appointment.status !== AppointmentStatus.CONFIRMED || appointment.startAt <= now) {
        await this.finishSkipped(tx, job.hospitalId, job.reminderId, claimToken, delivery.id, 'APPOINTMENT_NOT_CONFIRMED');
        return null;
      }

      const preference = await tx.notificationPreference.findFirst({
        where: { hospitalId: job.hospitalId, userId: notification.recipientUserId, channel },
        select: { enabled: true },
      });
      if (preference && !preference.enabled) {
        await this.finishSkipped(tx, job.hospitalId, job.reminderId, claimToken, delivery.id, 'CHANNEL_DISABLED');
        return null;
      }

      const recipient = channel === NotificationChannel.EMAIL
        ? notification.recipient.email
        : notification.recipient.phoneVerifiedAt ? notification.recipient.phone : null;
      if (!recipient) {
        await this.finishSkipped(tx, job.hospitalId, job.reminderId, claimToken, delivery.id, 'RECIPIENT_UNAVAILABLE');
        return null;
      }

      const attempt = await tx.notificationDelivery.updateMany({
        where: { hospitalId: job.hospitalId, id: delivery.id, status: DeliveryStatus.QUEUED },
        data: { attemptCount: { increment: 1 } },
      });
      if (attempt.count !== 1) return null;

      return {
        hospitalId: job.hospitalId,
        outboxId: job.reminderId,
        deliveryId: delivery.id,
        claimToken,
        channel,
        recipient,
        startAt: appointment.startAt,
        timezone: appointment.scheduledTimezone,
      };
    });
  }

  private async finishExistingDelivery(
    tx: Prisma.TransactionClient,
    hospitalId: string,
    outboxId: string,
    claimToken: string,
    deliveryStatus: DeliveryStatus,
  ): Promise<void> {
    const terminalStatus = deliveryStatus === DeliveryStatus.FAILED
      ? AppointmentReminderOutboxStatus.FAILED
      : AppointmentReminderOutboxStatus.COMPLETED;
    await tx.appointmentReminderOutbox.updateMany({
      where: { hospitalId, id: outboxId, status: AppointmentReminderOutboxStatus.CLAIMED, claimToken },
      data: {
        status: terminalStatus,
        claimToken: null,
        leaseUntil: null,
        completedAt: new Date(),
        failedAt: deliveryStatus === DeliveryStatus.FAILED ? new Date() : null,
        lastErrorCode: deliveryStatus === DeliveryStatus.FAILED ? 'DELIVERY_ALREADY_FAILED' : null,
      },
    });
  }

  private async finishSkipped(
    tx: Prisma.TransactionClient,
    hospitalId: string,
    outboxId: string,
    claimToken: string,
    deliveryId: string,
    code: string,
  ): Promise<void> {
    const attempt = await tx.notificationDelivery.updateMany({
      where: { hospitalId, id: deliveryId, status: DeliveryStatus.QUEUED },
      data: { attemptCount: { increment: 1 } },
    });
    if (attempt.count === 1) {
      await tx.notificationDelivery.updateMany({
        where: { hospitalId, id: deliveryId, status: DeliveryStatus.QUEUED },
        data: { status: DeliveryStatus.FAILED, failedAt: new Date(), sanitizedErrorCode: code },
      });
    }
    await tx.appointmentReminderOutbox.updateMany({
      where: { hospitalId, id: outboxId, status: AppointmentReminderOutboxStatus.CLAIMED, claimToken },
      data: {
        status: AppointmentReminderOutboxStatus.COMPLETED,
        claimToken: null,
        leaseUntil: null,
        completedAt: new Date(),
        lastErrorCode: code,
      },
    });
  }

  private async complete(claimed: ClaimedReminder): Promise<void> {
    await this.prisma.withWriteContext({ systemJob: true, hospitalId: claimed.hospitalId }, async (tx) => {
      const sent = await tx.notificationDelivery.updateMany({
        where: { hospitalId: claimed.hospitalId, id: claimed.deliveryId, status: DeliveryStatus.QUEUED },
        data: { status: DeliveryStatus.SENT, sentAt: new Date() },
      });
      if (sent.count !== 1) throw new Error('Appointment reminder delivery was not queued when provider accepted it');
      const outbox = await tx.appointmentReminderOutbox.updateMany({
        where: { hospitalId: claimed.hospitalId, id: claimed.outboxId, status: AppointmentReminderOutboxStatus.CLAIMED, claimToken: claimed.claimToken },
        data: {
          status: AppointmentReminderOutboxStatus.COMPLETED,
          claimToken: null,
          leaseUntil: null,
          completedAt: new Date(),
          lastErrorCode: null,
        },
      });
      if (outbox.count !== 1) throw new Error('Appointment reminder outbox claim expired before completion');
    });
  }

  private releaseForRetry(claimed: ClaimedReminder): Promise<unknown> {
    return this.prisma.withWriteContext({ systemJob: true, hospitalId: claimed.hospitalId }, (tx) => tx.appointmentReminderOutbox.updateMany({
      where: { hospitalId: claimed.hospitalId, id: claimed.outboxId, status: AppointmentReminderOutboxStatus.CLAIMED, claimToken: claimed.claimToken },
      data: {
        status: AppointmentReminderOutboxStatus.PENDING,
        claimToken: null,
        leaseUntil: null,
        nextDispatchAt: new Date(Date.now() + 30_000),
        lastErrorCode: 'PROVIDER_FAILURE',
      },
    }));
  }

  private fail(claimed: ClaimedReminder, code: string): Promise<unknown> {
    return this.prisma.withWriteContext({ systemJob: true, hospitalId: claimed.hospitalId }, async (tx) => {
      const failed = await tx.notificationDelivery.updateMany({
        where: { hospitalId: claimed.hospitalId, id: claimed.deliveryId, status: DeliveryStatus.QUEUED, attemptCount: { gt: 0 } },
        data: { status: DeliveryStatus.FAILED, failedAt: new Date(), sanitizedErrorCode: code },
      });
      if (failed.count !== 1) throw new Error('Appointment reminder could not record its terminal delivery failure');
      return tx.appointmentReminderOutbox.updateMany({
        where: { hospitalId: claimed.hospitalId, id: claimed.outboxId, status: AppointmentReminderOutboxStatus.CLAIMED, claimToken: claimed.claimToken },
        data: {
          status: AppointmentReminderOutboxStatus.FAILED,
          claimToken: null,
          leaseUntil: null,
          completedAt: new Date(),
          failedAt: new Date(),
          lastErrorCode: code,
        },
      });
    });
  }

  private async sendEmail(to: string, startAt: Date, timezone: string): Promise<void> {
    if (this.config.get<string>('TEST_PROVIDER_MODE') === 'true') return;
    const when = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short', timeZone: timezone }).format(startAt);
    await this.email.send(to, 'Appointment reminder', `Reminder: your appointment is scheduled for ${when}.`);
  }

  private async sendSms(to: string, startAt: Date, timezone: string): Promise<void> {
    if (this.config.get<string>('TEST_PROVIDER_MODE') === 'true') return;
    const accountSid = this.config.get<string>('TWILIO_ACCOUNT_SID');
    const authToken = this.config.get<string>('TWILIO_AUTH_TOKEN');
    const from = this.config.get<string>('TWILIO_FROM_NUMBER');
    if (!accountSid || !authToken || !from) throw new Error('SMS delivery is not configured');
    const when = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short', timeZone: timezone }).format(startAt);
    const body = new URLSearchParams({ To: to, From: from, Body: `Reminder: your appointment is scheduled for ${when}.` });
    const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`, {
      method: 'POST',
      headers: { authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`SMS provider returned HTTP ${response.status}`);
  }

  logFailure(job: Job<AppointmentReminderJob> | undefined, error: Error): void {
    this.logger.warn(`Appointment reminder ${job?.id ?? 'unknown'} (${job?.name ?? 'unknown'}) failed: ${error.name}`);
  }
}

@Processor('appointment-reminder-emails', { concurrency: 5 })
export class AppointmentReminderEmailProcessor extends WorkerHost {
  constructor(private readonly delivery: AppointmentReminderDeliveryService) { super(); }

  process(job: Job<AppointmentReminderJob>): Promise<void> {
    return this.delivery.deliver(job, NotificationChannel.EMAIL);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<AppointmentReminderJob> | undefined, error: Error): void {
    this.delivery.logFailure(job, error);
  }
}

@Processor('appointment-reminder-sms', { concurrency: 5 })
export class AppointmentReminderSmsProcessor extends WorkerHost {
  constructor(private readonly delivery: AppointmentReminderDeliveryService) { super(); }

  process(job: Job<AppointmentReminderJob>): Promise<void> {
    return this.delivery.deliver(job, NotificationChannel.SMS);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<AppointmentReminderJob> | undefined, error: Error): void {
    this.delivery.logFailure(job, error);
  }
}
