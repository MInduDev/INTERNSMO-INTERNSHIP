import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SmtpEmailService } from '../email/smtp-email.service';

export abstract class EmailProvider {
  abstract send(to: string, subject: string, text: string): Promise<{ providerMessageId?: string }>;
}

export abstract class SmsProvider {
  abstract send(to: string, text: string): Promise<{ providerMessageId?: string }>;
}

@Injectable()
export class SmtpEmailProvider extends EmailProvider {
  constructor(private readonly email: SmtpEmailService) { super(); }
  async send(to: string, subject: string, text: string) {
    const result = await this.email.send(to, subject, text);
    return { providerMessageId: result.messageId };
  }
}

@Injectable()
export class TwilioSmsProvider extends SmsProvider {
  constructor(private readonly config: ConfigService) { super(); }
  async send(to: string, text: string) {
    if (this.config.get<string>('TEST_PROVIDER_MODE') === 'true') {
      return { providerMessageId: `test-sms-${Buffer.from(to).toString('base64url').slice(0, 32)}` };
    }
    const accountSid = this.config.get<string>('TWILIO_ACCOUNT_SID');
    const authToken = this.config.get<string>('TWILIO_AUTH_TOKEN');
    const from = this.config.get<string>('TWILIO_FROM_NUMBER');
    if (!accountSid || !authToken || !from) throw new Error('SMS delivery is not configured');
    const body = new URLSearchParams({ To: to, From: from, Body: text });
    const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`, {
      method: 'POST',
      headers: { authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`SMS provider returned HTTP ${response.status}`);
    const result = await response.json() as { sid?: string };
    return { providerMessageId: result.sid };
  }
}
