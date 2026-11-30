import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer, { Transporter } from 'nodemailer';

@Injectable()
export class SmtpEmailService {
  private transporter: Transporter | null = null;

  constructor(private readonly config: ConfigService) {}

  isConfigured(): boolean {
    if (this.config.get<string>('TEST_PROVIDER_MODE') === 'true') return true;
    return Boolean(this.config.get<string>('SMTP_HOST') && this.config.get<string>('SMTP_FROM_EMAIL'));
  }

  async send(to: string, subject: string, text: string): Promise<{ messageId?: string }> {
    if (this.config.get<string>('TEST_PROVIDER_MODE') === 'true') {
      return { messageId: `test-email-${Buffer.from(`${to}:${subject}`).toString('base64url').slice(0, 32)}` };
    }

    const smtp = this.getTransporter();
    const fromEmail = this.config.get<string>('SMTP_FROM_EMAIL');
    if (!fromEmail) throw new Error('SMTP_FROM_EMAIL is not configured');
    const fromName = this.config.get<string>('SMTP_FROM_NAME', 'MedCore HMS');
    const info = await smtp.sendMail({
      from: { name: fromName, address: fromEmail },
      to,
      subject,
      text,
    });
    return { messageId: info.messageId };
  }

  private getTransporter(): Transporter {
    if (this.transporter) return this.transporter;
    const host = this.config.get<string>('SMTP_HOST');
    if (!host) throw new Error('SMTP_HOST is not configured');
    const port = Number(this.config.get<string>('SMTP_PORT', '1025'));
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('SMTP_PORT must be a valid TCP port');
    const username = this.config.get<string>('SMTP_USER');
    const password = this.config.get<string>('SMTP_PASSWORD');
    this.transporter = nodemailer.createTransport({
      host,
      port,
      secure: this.config.get<string>('SMTP_SECURE') === 'true',
      ...(username && password ? { auth: { user: username, pass: password } } : {}),
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 10_000,
    });
    return this.transporter;
  }
}
