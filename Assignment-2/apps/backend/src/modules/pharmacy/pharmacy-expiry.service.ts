import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectQueue, OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Job, Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { SYSTEM_ACTOR_ID } from '../../common/system-actor';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class PharmacyExpiryScheduler implements OnModuleInit, OnModuleDestroy {
  constructor(@InjectQueue('pharmacy-expiry') private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    await this.queue.upsertJobScheduler(
      'nightly-expiry-quarantine',
      { pattern: '0 2 * * *' },
      { name: 'nightly-expiry-quarantine', data: {}, opts: { removeOnComplete: { count: 100 }, removeOnFail: { count: 100 } } },
    );
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue.removeJobScheduler('nightly-expiry-quarantine');
  }
}

@Processor('pharmacy-expiry', { concurrency: 1 })
export class PharmacyExpiryProcessor extends WorkerHost {
  private readonly logger = new Logger(PharmacyExpiryProcessor.name);
  constructor(private readonly prisma: PrismaService) { super(); }

  async process(job: Job): Promise<void> {
    await this.prisma.withWriteContext({ userId: SYSTEM_ACTOR_ID, systemJob: true, requestId: randomUUID() }, async (tx) => {
      const hospitals = await tx.hospital.findMany({ where: { isPlatformTenant: false, isActive: true }, select: { id: true } });
      for (const hospital of hospitals) {
        const batches = await tx.medicineBatch.findMany({
          where: { hospitalId: hospital.id, quantityOnHand: { gt: 0 } },
          select: { id: true },
        });
        for (const batch of batches) {
          await tx.$queryRaw<Array<{ quarantined: boolean }>>`
            SELECT "medcore_quarantine_expired_batch"(${hospital.id}::uuid, ${batch.id}::uuid) AS quarantined
          `;
        }
      }
    });
    this.logger.log(`Pharmacy expiry quarantine job completed (${job.id ?? 'manual'})`);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): void {
    this.logger.warn(`Pharmacy expiry job ${job?.id ?? 'unknown'} failed: ${error.name}`);
  }
}
