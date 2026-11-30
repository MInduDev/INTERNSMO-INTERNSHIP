import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { SmtpEmailService } from '../email/smtp-email.service';

interface EmailJob { to: string; subject: string; text: string }

@Processor('emails', { concurrency: 5 })
export class EmailProcessor extends WorkerHost {
  private readonly logger = new Logger(EmailProcessor.name);

  constructor(private readonly email: SmtpEmailService) { super(); }

  async process(job: Job<EmailJob>): Promise<void> {
    await this.email.send(job.data.to, job.data.subject, job.data.text);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<EmailJob> | undefined, error: Error): void {
    this.logger.warn(`Email queue job ${job?.id ?? 'unknown'} (${job?.name ?? 'unknown'}) failed: ${error.name}`);
  }
}
