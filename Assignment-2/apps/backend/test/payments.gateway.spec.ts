import { ConfigService } from '@nestjs/config';
import { createHmac } from 'node:crypto';
import { RazorpayGateway } from '../src/modules/payments/gateways/razorpay.gateway';

describe('RazorpayGateway signature verification', () => {
  const config = new ConfigService({
    RAZORPAY_KEY_ID: 'rzp_test_key',
    RAZORPAY_KEY_SECRET: 'test_key_secret',
    RAZORPAY_WEBHOOK_SECRET: 'test_webhook_secret',
  });
  const gateway = new RazorpayGateway(config);

  it('accepts a valid checkout signature and rejects a tampered signature', () => {
    const orderId = 'order_test';
    const paymentId = 'pay_test';
    const valid = createHmac('sha256', 'test_key_secret').update(`${orderId}|${paymentId}`).digest('hex');
    expect(gateway.verifyPayment(orderId, paymentId, valid)).toBe(true);
    const tampered = `${valid.slice(0, -1)}${valid.endsWith('0') ? '1' : '0'}`;
    expect(gateway.verifyPayment(orderId, paymentId, tampered)).toBe(false);
  });

  it('accepts a valid webhook signature and rejects replayed tampering', () => {
    const raw = Buffer.from('{"event":"payment.captured","payload":{}}');
    const valid = createHmac('sha256', 'test_webhook_secret').update(raw).digest('hex');
    expect(gateway.verifyWebhook(raw, valid)).toBe(true);
    expect(gateway.verifyWebhook(Buffer.from(`${raw.toString()}-tampered`), valid)).toBe(false);
  });
});
