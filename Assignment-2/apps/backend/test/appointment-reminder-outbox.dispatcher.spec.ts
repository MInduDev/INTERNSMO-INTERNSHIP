import { AppointmentReminderOutboxStatus, NotificationChannel, Prisma } from '@prisma/client';
import { Logger } from '@nestjs/common';
import { Queue } from 'bullmq';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import { AppointmentReminderOutboxDispatcher } from '../src/modules/appointments/appointment-reminder-outbox.dispatcher';
import { AppointmentReminderJob } from '../src/modules/appointments/appointment-reminder.processor';

const hospitalId = 'c61b2f3a-5798-4678-97c3-0c1a8bdf8271';
const reminderId = 'f57e8400-e29b-41d4-a716-446655440000';
type DispatchRow = Prisma.AppointmentReminderOutboxGetPayload<{
  include: { notificationDelivery: { select: { channel: true } } };
}>;

function outboxRow(): DispatchRow {
  return {
    id: reminderId,
    hospitalId,
    notificationDeliveryId: '4a9f0e2e-2558-4efb-9dc1-9c2ca4786e80',
    dueAt: new Date(Date.now() + 60_000),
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
    notificationDelivery: { channel: NotificationChannel.EMAIL },
  } as DispatchRow;
}

function dispatcherHarness() {
  const rows = [outboxRow()];
  const findMany = jest.fn().mockResolvedValue(rows);
  const findHospitals = jest.fn().mockResolvedValue([{ id: hospitalId }]);
  const updateMany = jest.fn().mockResolvedValue({ count: 1 });
  const transaction = { appointmentReminderOutbox: { findMany, updateMany } };
  const prisma = {
    hospital: { findMany: findHospitals },
    withWriteContext: jest.fn(async (_context: unknown, callback: (tx: Prisma.TransactionClient) => Promise<unknown>) => callback(transaction as unknown as Prisma.TransactionClient)),
  } as unknown as PrismaService;
  const getJob = jest.fn().mockResolvedValue(null);
  const add = jest.fn().mockResolvedValue({});
  const queue = { getJob, add } as unknown as Queue<AppointmentReminderJob>;
  const dispatcher = new AppointmentReminderOutboxDispatcher(prisma, queue, queue);
  return { dispatcher, prisma, findHospitals, findMany, updateMany, getJob, add };
}

describe('appointment reminder outbox dispatcher', () => {
  it('keeps database work pending when Redis is unavailable and dispatches it after recovery', async () => {
    const harness = dispatcherHarness();
    const logger = Reflect.get(harness.dispatcher, 'logger') as Logger;
    const warning = jest.spyOn(logger, 'warn');
    harness.getJob.mockRejectedValueOnce(new Error('Redis unavailable'));

    await harness.dispatcher.dispatchPending();

    expect(warning).toHaveBeenCalledWith(expect.stringContaining(`Appointment reminder ${reminderId} remains in the outbox`));
    expect(harness.add).not.toHaveBeenCalled();
    expect(harness.updateMany).not.toHaveBeenCalled();

    await harness.dispatcher.dispatchPending();

    expect(harness.add).toHaveBeenCalledWith(
      'appointment-reminder',
      { hospitalId, reminderId },
      expect.objectContaining({ jobId: reminderId, delay: expect.any(Number) }),
    );
    expect(harness.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ hospitalId, id: reminderId, status: AppointmentReminderOutboxStatus.PENDING }),
      data: expect.objectContaining({ nextDispatchAt: expect.any(Date) }),
    }));
  });

  it('reconstructs queued work from the outbox after a dispatcher restart and Redis job loss', async () => {
    const harness = dispatcherHarness();
    await harness.dispatcher.dispatchPending();
    expect(harness.add).toHaveBeenCalledTimes(1);

    harness.getJob.mockResolvedValueOnce(null);
    const restartedDispatcher = new AppointmentReminderOutboxDispatcher(
      harness.prisma,
      { getJob: harness.getJob, add: harness.add } as unknown as Queue<AppointmentReminderJob>,
      { getJob: harness.getJob, add: harness.add } as unknown as Queue<AppointmentReminderJob>,
    );
    await restartedDispatcher.dispatchPending();

    expect(harness.add).toHaveBeenCalledTimes(2);
    expect(harness.add.mock.calls[0][2]).toMatchObject({ jobId: reminderId });
    expect(harness.add.mock.calls[1][2]).toMatchObject({ jobId: reminderId });
  });

  it('clears its timer and waits for an in-flight scan before shutdown completes', async () => {
    jest.useFakeTimers();
    try {
      const harness = dispatcherHarness();
      let resolveHospitals!: (hospitals: Array<{ id: string }>) => void;
      const pendingHospitals = new Promise<Array<{ id: string }>>((resolve) => { resolveHospitals = resolve; });
      harness.findHospitals.mockImplementationOnce(() => pendingHospitals);

      harness.dispatcher.onModuleInit();
      const shutdown = harness.dispatcher.onModuleDestroy();
      expect(jest.getTimerCount()).toBe(0);

      let shutdownCompleted = false;
      void shutdown.then(() => { shutdownCompleted = true; });
      await Promise.resolve();
      expect(shutdownCompleted).toBe(false);

      resolveHospitals([{ id: hospitalId }]);
      await shutdown;
      expect(shutdownCompleted).toBe(true);
      expect(harness.findHospitals).toHaveBeenCalledTimes(1);

      await harness.dispatcher.dispatchPending();
      expect(harness.findHospitals).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });
});
