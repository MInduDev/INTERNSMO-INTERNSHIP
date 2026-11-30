import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { NotificationChannel, NotificationEventType, Prisma } from '@prisma/client';
import { AuthenticatedActor } from '../../common/auth-types';
import { PrismaService } from '../prisma/prisma.service';

export interface CreateNotificationInput {
  hospitalId: string;
  recipientUserId: string;
  eventType: NotificationEventType;
  idempotencyKey: string;
  appointmentId?: string;
  labResultId?: string;
  prescriptionId?: string;
  invoiceId?: string;
  paymentAttemptId?: string;
  medicineBatchId?: string;
  channels?: NotificationChannel[];
}

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async createEvent(tx: Prisma.TransactionClient, input: CreateNotificationInput): Promise<void> {
    const existing = await tx.notification.findFirst({
      where: { hospitalId: input.hospitalId, idempotencyKey: input.idempotencyKey },
      select: { id: true },
    });
    if (existing) return;

    const recipient = await tx.user.findFirst({
      where: { hospitalId: input.hospitalId, id: input.recipientUserId, isActive: true },
      select: { email: true, phone: true, phoneVerifiedAt: true },
    });
    if (!recipient) return;

    const created = await tx.notification.createMany({ data: [{
      hospitalId: input.hospitalId,
      recipientUserId: input.recipientUserId,
      eventType: input.eventType,
      idempotencyKey: input.idempotencyKey,
      appointmentId: input.appointmentId,
      labResultId: input.labResultId,
      prescriptionId: input.prescriptionId,
      invoiceId: input.invoiceId,
      paymentAttemptId: input.paymentAttemptId,
      medicineBatchId: input.medicineBatchId,
    }], skipDuplicates: true });
    if (created.count === 0) return;
    const notification = await tx.notification.findFirstOrThrow({
      where: { hospitalId: input.hospitalId, idempotencyKey: input.idempotencyKey },
    });
    const expiresAt = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);
    const channels = new Set(input.channels ?? [NotificationChannel.IN_APP]);
    const deliveries: Prisma.NotificationDeliveryCreateManyInput[] = [...channels].map((channel) => ({
        hospitalId: input.hospitalId,
        notificationId: notification.id,
        channel,
        expiresAt,
      }));
    if (deliveries.length) await tx.notificationDelivery.createMany({ data: deliveries, skipDuplicates: true });
  }

  async list(actor: AuthenticatedActor, page = 1, pageSize = 20) {
    const safePage = Math.max(1, page);
    const safeSize = Math.min(100, Math.max(1, pageSize));
    const where = { hospitalId: actor.hospitalId, recipientUserId: actor.userId };
    const [total, items] = await Promise.all([
      this.prisma.notification.count({ where }),
      this.prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (safePage - 1) * safeSize,
        take: safeSize,
        include: { deliveries: { select: { channel: true, status: true, sentAt: true } } },
      }),
    ]);
    return { items: items.map((item) => ({ id: item.id, type: item.eventType, eventType: item.eventType, channel: item.deliveries.map((delivery) => delivery.channel).join(', ') || NotificationChannel.IN_APP, status: item.readAt ? 'COMPLETED' : 'PENDING', metadata: {}, readAt: item.readAt, createdAt: item.createdAt, related: {
      appointmentId: item.appointmentId, labResultId: item.labResultId, prescriptionId: item.prescriptionId,
      invoiceId: item.invoiceId, paymentAttemptId: item.paymentAttemptId, medicineBatchId: item.medicineBatchId,
    }, deliveries: item.deliveries })), page: safePage, pageSize: safeSize, total };
  }

  async unreadCount(actor: AuthenticatedActor) {
    const count = await this.prisma.notification.count({
      where: { hospitalId: actor.hospitalId, recipientUserId: actor.userId, readAt: null },
    });
    return { unreadCount: count };
  }

  async markRead(actor: AuthenticatedActor, id: string) {
    const notification = await this.prisma.notification.findFirst({
      where: { hospitalId: actor.hospitalId, recipientUserId: actor.userId, id },
    });
    if (!notification) throw new NotFoundException({ code: 'NOTIFICATION_NOT_FOUND', message: 'Notification was not found' });
    if (notification.readAt) return notification;
    return this.prisma.notification.update({
      where: { id: notification.id, hospitalId: actor.hospitalId },
      data: { readAt: new Date() },
    });
  }

  async updatePreference(actor: AuthenticatedActor, channel: NotificationChannel, enabled: boolean) {
    if (channel !== NotificationChannel.EMAIL && channel !== NotificationChannel.SMS && channel !== NotificationChannel.IN_APP) {
      throw new ForbiddenException({ code: 'INVALID_NOTIFICATION_CHANNEL', message: 'Invalid notification channel' });
    }
    return this.prisma.notificationPreference.upsert({
      where: { hospitalId_userId_channel: { hospitalId: actor.hospitalId, userId: actor.userId, channel } },
      create: { hospitalId: actor.hospitalId, userId: actor.userId, channel, enabled, consentUpdatedAt: new Date() },
      update: { enabled, consentUpdatedAt: new Date() },
    });
  }

  async preferences(actor: AuthenticatedActor) {
    return this.prisma.notificationPreference.findMany({
      where: { hospitalId: actor.hospitalId, userId: actor.userId },
      orderBy: { channel: 'asc' },
    });
  }
}
