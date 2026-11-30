import { ConfigService } from '@nestjs/config';
import { AppointmentReminderOutboxStatus, AppointmentStatus, DeliveryStatus, NotificationChannel, NotificationEventType, Prisma } from '@prisma/client';
import { Job } from 'bullmq';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import { AppointmentReminderDeliveryService, AppointmentReminderJob } from '../src/modules/appointments/appointment-reminder.processor';

const hospitalId = 'c61b2f3a-5798-4678-97c3-0c1a8bdf8271';
const reminderId = 'f57e8400-e29b-41d4-a716-446655440000';
const deliveryId = '4a9f0e2e-2558-4efb-9dc1-9c2ca4786e80';
type ReminderOutbox = Prisma.AppointmentReminderOutboxGetPayload<{
  include: {
    notificationDelivery: {
      include: {
        notification: {
          include: {
            appointment: true;
            recipient: { select: { email: true; phone: true; phoneVerifiedAt: true } };
          };
        };
      };
    };
  };
}>;

function outboxRow(appointmentStatus: AppointmentStatus = AppointmentStatus.CONFIRMED): ReminderOutbox {
  return {
    id: reminderId,
    hospitalId,
    notificationDeliveryId: deliveryId,
    dueAt: new Date(Date.now() - 1_000),
    status: AppointmentReminderOutboxStatus.PENDING,
    attemptCount: 0,
    nextDispatchAt: new Date(),
    claimToken: null,
    leaseUntil: null,
    lastErrorCode: null,
    completedAt: null,
    failedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    notificationDelivery: {
      id: deliveryId,
      hospitalId,
      status: DeliveryStatus.QUEUED,
      channel: NotificationChannel.EMAIL,
      attemptCount: 0,
      notification: {
        eventType: NotificationEventType.APPOINTMENT_REMINDER_24H,
        recipientUserId: 'patient-user-id',
        appointment: {
          deletedAt: null,
          status: appointmentStatus,
          startAt: new Date(Date.now() + 60 * 60_000),
          scheduledTimezone: 'UTC',
        },
        recipient: { email: 'patient@example.test', phone: '+15551234567', phoneVerifiedAt: new Date() },
      },
    },
  } as ReminderOutbox;
}

function workerHarness(status: AppointmentStatus = AppointmentStatus.CONFIRMED) {
  const outbox = outboxRow(status);
  const outboxUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
  const deliveryUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
  const findOutbox = jest.fn().mockResolvedValue(outbox);
  const findPreference = jest.fn().mockResolvedValue(null);
  const transaction = {
    appointmentReminderOutbox: { findFirst: findOutbox, updateMany: outboxUpdateMany },
    notificationDelivery: { updateMany: deliveryUpdateMany },
    notificationPreference: { findFirst: findPreference },
  };
  const prisma = {
    withWriteContext: jest.fn(async (_context: unknown, callback: (tx: Prisma.TransactionClient) => Promise<unknown>) => callback(transaction as unknown as Prisma.TransactionClient)),
  } as unknown as PrismaService;
  const config = {
    get: () => undefined,
  } as unknown as ConfigService;
  const email = { send: jest.fn().mockResolvedValue({ messageId: 'mailpit-message-id' }) };
  const service = new AppointmentReminderDeliveryService(prisma, config, email as never);
  const job = {
    id: reminderId,
    data: { hospitalId, reminderId },
    opts: { attempts: 3 },
    attemptsMade: 0,
  } as unknown as Job<AppointmentReminderJob>;
  return { service, job, outboxUpdateMany, deliveryUpdateMany, findPreference, email };
}

describe('appointment reminder delivery', () => {
  it('does not send reminders after an appointment is cancelled', async () => {
    const harness = workerHarness(AppointmentStatus.CANCELLED);
    await harness.service.deliver(harness.job, NotificationChannel.EMAIL);

    expect(harness.email.send).not.toHaveBeenCalled();
    expect(harness.findPreference).not.toHaveBeenCalled();
    expect(harness.deliveryUpdateMany.mock.calls.map(([args]) => args.data)).toEqual([
      { attemptCount: { increment: 1 } },
      { status: DeliveryStatus.FAILED, failedAt: expect.any(Date), sanitizedErrorCode: 'APPOINTMENT_NOT_CONFIRMED' },
    ]);
    expect(harness.outboxUpdateMany.mock.calls[1][0].data).toMatchObject({
      status: AppointmentReminderOutboxStatus.COMPLETED,
      lastErrorCode: 'APPOINTMENT_NOT_CONFIRMED',
    });
  });

  it('releases transient provider failures for BullMQ retry and completes after a later success', async () => {
    const harness = workerHarness();
    harness.email.send
      .mockRejectedValueOnce(new Error('SMTP connection failed'))
      .mockResolvedValueOnce({ messageId: 'mailpit-message-id' });

    await expect(harness.service.deliver(harness.job, NotificationChannel.EMAIL)).rejects.toThrow('SMTP connection failed');
    expect(harness.outboxUpdateMany.mock.calls[1][0].data).toMatchObject({
      status: AppointmentReminderOutboxStatus.PENDING,
      lastErrorCode: 'PROVIDER_FAILURE',
    });

    await harness.service.deliver({ ...harness.job, attemptsMade: 1 } as Job<AppointmentReminderJob>, NotificationChannel.EMAIL);

    expect(harness.email.send).toHaveBeenCalledTimes(2);
    expect(harness.deliveryUpdateMany.mock.calls.map(([args]) => args.data)).toEqual([
      { attemptCount: { increment: 1 } },
      { attemptCount: { increment: 1 } },
      { status: DeliveryStatus.SENT, sentAt: expect.any(Date) },
    ]);
    expect(harness.outboxUpdateMany.mock.calls[3][0].data).toMatchObject({
      status: AppointmentReminderOutboxStatus.COMPLETED,
    });
  });

  it('allows only one provider dispatch when duplicate jobs race to claim an outbox row', async () => {
    const harness = workerHarness();
    harness.outboxUpdateMany.mockReset()
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValue({ count: 1 });

    await Promise.all([
      harness.service.deliver(harness.job, NotificationChannel.EMAIL),
      harness.service.deliver(harness.job, NotificationChannel.EMAIL),
    ]);

    expect(harness.email.send).toHaveBeenCalledTimes(1);
  });
});
