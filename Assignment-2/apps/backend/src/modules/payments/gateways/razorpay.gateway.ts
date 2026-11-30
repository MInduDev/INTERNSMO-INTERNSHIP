import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'node:crypto';

@Injectable()
export class RazorpayGateway {
  constructor(private readonly config: ConfigService) {}

  private credentials(): { keyId: string; keySecret: string } {
    const keyId = this.config.get<string>('RAZORPAY_KEY_ID');
    const keySecret = this.config.get<string>('RAZORPAY_KEY_SECRET');
    if (!keyId || !keySecret) throw new ServiceUnavailableException({ code: 'RAZORPAY_NOT_CONFIGURED', message: 'Razorpay test credentials are not configured' });
    return { keyId, keySecret };
  }

  async createOrder(amountMinor: number, invoiceId: string, hospitalId: string): Promise<{ id: string }> {
    if (this.config.get<string>('TEST_PROVIDER_MODE') === 'true') {
      return { id: `test-order-${Buffer.from(`${hospitalId}:${invoiceId}`).toString('base64url').slice(0, 32)}` };
    }
    const { keyId, keySecret } = this.credentials();
    const response = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: { Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: amountMinor, currency: 'INR', receipt: invoiceId, notes: { hospitalId, invoiceId } }),
    });
    if (!response.ok) throw new ServiceUnavailableException({ code: 'RAZORPAY_ORDER_FAILED', message: 'Razorpay could not create the payment order' });
    const body = await response.json() as { id?: string };
    if (!body.id) throw new ServiceUnavailableException({ code: 'RAZORPAY_ORDER_FAILED', message: 'Razorpay returned an invalid order response' });
    return { id: body.id };
  }

  verifyPayment(orderId: string, paymentId: string, signature: string): boolean {
    if (this.config.get<string>('TEST_PROVIDER_MODE') === 'true') {
      return orderId.startsWith('test-order-') && paymentId.startsWith('test-payment-') && signature === 'test-signature';
    }
    const { keySecret } = this.credentials();
    const expected = createHmac('sha256', keySecret).update(`${orderId}|${paymentId}`).digest('hex');
    const supplied = Buffer.from(signature);
    const calculated = Buffer.from(expected);
    return supplied.length === calculated.length && timingSafeEqual(supplied, calculated);
  }

  verifyWebhook(rawBody: Buffer, signature: string): boolean {
    const secret = this.config.get<string>('RAZORPAY_WEBHOOK_SECRET');
    if (!secret) return false;
    const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
    const supplied = Buffer.from(signature);
    const calculated = Buffer.from(expected);
    return supplied.length === calculated.length && timingSafeEqual(supplied, calculated);
  }
}
