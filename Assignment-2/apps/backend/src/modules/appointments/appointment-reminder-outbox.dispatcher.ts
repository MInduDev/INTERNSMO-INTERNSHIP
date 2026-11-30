import { OnModuleDestroy, OnModuleInit, Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { AppointmentReminderOutboxStatus, NotificationChannel, Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service';
import type { AppointmentReminderJob } from './appointment-reminder.processor';

const DISPATCH_INTERVAL_MS = 5_000;
const REDIS_RECHECK_MS = 30_000;
const DISPATCH_LOOKAHEAD_MS = 60 * 60_000;
const CLAIM_LEASE_MS = 120_000;
const DISPATCH_BATCH_SIZE = 100;

type DispatchRow = Prisma.AppointmentReminderOutboxGetPayload<{
  include: { notificationDelivery: { select: { channel: true } } };
}>;

@Injectable()
export class AppointmentReminderOutboxDispatcher implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AppointmentReminderOutboxDispatcher.name);
  private timer?: NodeJS.Timeout;
  private dispatching?: Promise<void>;
  private stopping = false;

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue('appointment-reminder-emails') private readonly emailQueue: Queue<AppointmentReminderJob>,
    @InjectQueue('appointment-reminder-sms') private readonly smsQueue: Queue<AppointmentReminderJob>,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => { void this.dispatchPending(); }, DISPATCH_INTERVAL_MS);
    this.timer.unref();
    void this.dispatchPending();
  }

  async onModuleDestroy(): Promise<void> {
    await this.stop();
  }

  async stop(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    await this.dispatching;
  }

  dispatchPending(): Promise<void> {
    if (this.stopping) return this.dispatching ?? Promise.resolve();
    if (this.dispatching) return this.dispatching;
    this.dispatching = this.scanPending().finally(() => { this.dispatching = undefined; });
    return this.dispatching;
  }

  private async scanPending(): Promise<void> {
    try {
      const hospitals = await this.prisma.hospital.findMany({
        where: { isPlatformTenant: false },
        select: { id: true },
      });
      for (const hospital of hospitals) await this.dispatchHospital(hospital.id);
    } catch (error) {
      this.logger.error(`Appointment reminder outbox scan failed: ${error instanceof Error ? error.name : 'unknown error'}`);
    }
  }

  private async dispatchHospital(hospitalId: string): Promise<void> {
    const now = new Date();
    const rows = await this.prisma.withWriteContext({ systemJob: true, hospitalId }, (tx) => tx.appointmentReminderOutbox.findMany({
      where: {
        OR: [
          { status: AppointmentReminderOutboxStatus.PENDING, nextDispatchAt: { lte: now } },
          { status: AppointmentReminderOutboxStatus.CLAIMED, leaseUntil: { lte: now } },
        ],
      },
      include: { notificationDelivery: { select: { channel: true } } },
      orderBy: [{ nextDispatchAt: 'asc' }, { id: 'asc' }],
      take: DISPATCH_BATCH_SIZE,
    }));

    for (const row of rows) {
      try {
        await this.dispatchRow(hospitalId, row, now);
      } catch (error) {
        this.logger.warn(`Appointment reminder ${row.id} remains in the outbox: ${error instanceof Error ? error.name : 'unknown error'}`);
      }
    }
  }

  private async dispatchRow(hospitalId: string, row: DispatchRow, now: Date): Promise<void> {
    if (row.status === AppointmentReminderOutboxStatus.PENDING && row.dueAt.getTime() > now.getTime() + DISPATCH_LOOKAHEAD_MS) {
      await this.deferUntil(hospitalId, row.id, new Date(row.dueAt.getTime() - DISPATCH_LOOKAHEAD_MS));
      return;
    }

    const queue = row.notificationDelivery.channel === NotificationChannel.EMAIL ? this.emailQueue : this.smsQueue;
    const job = await queue.getJob(row.id);
    const state = await this.getJobState(job);

    if (state === 'active') {
      if (row.status === AppointmentReminderOutboxStatus.CLAIMED) {
        await this.prisma.withWriteContext({ systemJob: true, hospitalId }, (tx) => tx.appointmentReminderOutbox.updateMany({
          where: { hospitalId, id: row.id, status: AppointmentReminderOutboxStatus.CLAIMED, claimToken: row.claimToken },
          data: { leaseUntil: new Date(now.getTime() + CLAIM_LEASE_MS) },
        }));
      } else {
        await this.deferRedisCheck(hospitalId, row.id, now, row.dueAt);
      }
      return;
    }

    if (row.status === AppointmentReminderOutboxStatus.CLAIMED) {
      await this.prisma.withWriteContext({ systemJob: true, hospitalId }, (tx) => tx.appointmentReminderOutbox.updateMany({
        where: { hospitalId, id: row.id, status: AppointmentReminderOutboxStatus.CLAIMED, leaseUntil: { lte: now } },
        data: {
          status: AppointmentReminderOutboxStatus.PENDING,
          claimToken: null,
          leaseUntil: null,
          nextDispatchAt: now,
        },
      }));
    }

    if (state === 'waiting' || state === 'delayed' || state === 'waiting-children' || state === 'prioritized') {
      await this.deferRedisCheck(hospitalId, row.id, now, row.dueAt);
      return;
    }

    if (job) await job.remove();
    const delay = Math.max(0, row.dueAt.getTime() - now.getTime());
    await queue.add('appointment-reminder', { hospitalId, reminderId: row.id }, { jobId: row.id, delay });
    await this.deferRedisCheck(hospitalId, row.id, now, row.dueAt);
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

  private deferRedisCheck(hospitalId: string, id: string, now: Date, dueAt: Date): Promise<unknown> {
    const beforeDue = new Date(dueAt.getTime() - REDIS_RECHECK_MS);
    const nextDispatchAt = beforeDue > now ? beforeDue : new Date(now.getTime() + REDIS_RECHECK_MS);
    return this.deferUntil(hospitalId, id, nextDispatchAt);
  }

  private deferUntil(hospitalId: string, id: string, nextDispatchAt: Date): Promise<unknown> {
    return this.prisma.withWriteContext({ systemJob: true, hospitalId }, (tx) => tx.appointmentReminderOutbox.updateMany({
      where: { hospitalId, id, status: AppointmentReminderOutboxStatus.PENDING },
      data: { nextDispatchAt },
    }));
  }
}
