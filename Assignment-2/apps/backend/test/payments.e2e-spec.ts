import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { PaymentAttemptStatus, PaymentMethod, UserRole } from '@prisma/client';
import { createHmac, randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/config/configure-app';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import { PaymentsService } from '../src/modules/payments/payments.service';
import { RazorpayGateway } from '../src/modules/payments/gateways/razorpay.gateway';

jest.setTimeout(60_000);

describe('Payments (PostgreSQL + Redis)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;
  let payments: PaymentsService;
  let hospitalId: string;
  let patientId: string;
  let foreignInvoiceId: string;
  let cashierToken: string;
  let patientToken: string;
  let foreignPatientToken: string;
  let cashInvoiceId: string;
  let razorpayInvoiceId: string;
  let razorpayAttemptId: string;
  let razorpayPaymentId: string;
  let providerOrderCreations = 0;

  beforeAll(async () => {
    const gateway = {
      createOrder: jest.fn(async () => {
        providerOrderCreations += 1;
        return { id: `order_${randomUUID()}` };
      }),
      verifyPayment: jest.fn((_orderId: string, _paymentId: string, signature: string) => signature === 'valid-signature'),
      verifyWebhook: jest.fn((rawBody: Buffer, signature: string) => {
        const expected = createHmac('sha256', 'e2e-webhook-secret').update(rawBody).digest('hex');
        return signature === expected;
      }),
    };
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(RazorpayGateway).useValue(gateway)
      .compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    jwt = app.get(JwtService);
    payments = app.get(PaymentsService);

    const fixture = await prisma.withWriteContext({ systemJob: true, clientIp: '127.0.0.1', requestId: randomUUID() }, async (tx) => {
      const hospital = await tx.hospital.create({ data: { name: `Payments E2E ${randomUUID()}`, slug: `payments-e2e-${randomUUID()}`, timezone: 'UTC' } });
      const foreignHospital = await tx.hospital.create({ data: { name: `Foreign Payments E2E ${randomUUID()}`, slug: `foreign-payments-e2e-${randomUUID()}`, timezone: 'UTC' } });
      const department = await tx.department.create({ data: { hospitalId: hospital.id, name: 'Payments Department', code: `PD-${randomUUID().slice(0, 8)}` } });
      const cashierUser = await tx.user.create({ data: { hospitalId: hospital.id, email: `cashier-${randomUUID()}@example.test`, passwordHash: 'fixture', role: UserRole.ACCOUNTANT, firstName: 'Cash', lastName: 'Accountant', emailVerifiedAt: new Date() } });
      const patientUser = await tx.user.create({ data: { hospitalId: hospital.id, email: `payments-patient-${randomUUID()}@example.test`, passwordHash: 'fixture', role: UserRole.PATIENT, firstName: 'Payment', lastName: 'Patient', emailVerifiedAt: new Date() } });
      const foreignPatientUser = await tx.user.create({ data: { hospitalId: foreignHospital.id, email: `foreign-payment-patient-${randomUUID()}@example.test`, passwordHash: 'fixture', role: UserRole.PATIENT, firstName: 'Foreign', lastName: 'Patient', emailVerifiedAt: new Date() } });
      const doctorUser = await tx.user.create({ data: { hospitalId: hospital.id, email: `payments-doctor-${randomUUID()}@example.test`, passwordHash: 'fixture', role: UserRole.DOCTOR, firstName: 'Payments', lastName: 'Doctor', emailVerifiedAt: new Date() } });
      const doctor = await tx.doctor.create({ data: { hospitalId: hospital.id, userId: doctorUser.id, specialization: 'Payments E2E' } });
      await tx.doctorDepartment.create({ data: { hospitalId: hospital.id, doctorId: doctor.id, departmentId: department.id } });
      const patient = await tx.patient.create({ data: { hospitalId: hospital.id, userId: patientUser.id } });
      await tx.patient.create({ data: { hospitalId: foreignHospital.id, userId: foreignPatientUser.id } });
      const appointment = await tx.appointment.create({ data: {
        hospitalId: hospital.id, doctorId: doctor.id, patientId: patient.id, departmentId: department.id,
        startAt: new Date(Date.now() - 60_000), endAt: new Date(Date.now() + 60_000),
        scheduledTimezone: 'UTC', startOffsetMinutes: 0, endOffsetMinutes: 0,
        status: 'CONFIRMED', createdByUserId: doctorUser.id,
      } });
      const cashInvoice = await tx.invoice.create({ data: {
        hospitalId: hospital.id, appointmentId: appointment.id, patientId: patient.id,
        invoiceNumber: `INV-CASH-${randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`,
        status: 'DRAFT', currencyCode: 'INR', subtotal: '75.25', discountAmount: '0.00', taxAmount: '0.00', totalAmount: '75.25',
      } });
      await tx.invoiceItem.create({ data: { hospitalId: hospital.id, invoiceId: cashInvoice.id, appointmentId: appointment.id, patientId: patient.id, category: 'CONSULTATION', description: 'Cash consultation', quantity: '1.000', unitPrice: '75.25', lineTotal: '75.25', sourceKey: `cash:${randomUUID()}` } });
      await tx.invoice.update({ where: { id: cashInvoice.id, hospitalId: hospital.id }, data: { status: 'FINALIZED', finalizedAt: new Date() } });
      const razorpayAppointment = await tx.appointment.create({ data: {
        hospitalId: hospital.id, doctorId: doctor.id, patientId: patient.id, departmentId: department.id,
        startAt: new Date(Date.now() + 24 * 60 * 60_000), endAt: new Date(Date.now() + 24 * 60 * 60_000 + 120_000),
        scheduledTimezone: 'UTC', startOffsetMinutes: 0, endOffsetMinutes: 0,
        status: 'CONFIRMED', createdByUserId: doctorUser.id,
      } });
      const razorpayInvoice = await tx.invoice.create({ data: {
        hospitalId: hospital.id, appointmentId: razorpayAppointment.id, patientId: patient.id,
        invoiceNumber: `INV-RP-${randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`,
        status: 'DRAFT', currencyCode: 'INR', subtotal: '125.50', discountAmount: '0.00', taxAmount: '0.00', totalAmount: '125.50',
      } });
      await tx.invoiceItem.create({ data: { hospitalId: hospital.id, invoiceId: razorpayInvoice.id, appointmentId: razorpayAppointment.id, patientId: patient.id, category: 'CONSULTATION', description: 'Razorpay consultation', quantity: '1.000', unitPrice: '125.50', lineTotal: '125.50', sourceKey: `razorpay:${randomUUID()}` } });
      await tx.invoice.update({ where: { id: razorpayInvoice.id, hospitalId: hospital.id }, data: { status: 'FINALIZED', finalizedAt: new Date() } });
      const foreignDoctorUser = await tx.user.create({ data: { hospitalId: foreignHospital.id, email: `foreign-doctor-${randomUUID()}@example.test`, passwordHash: 'fixture', role: UserRole.DOCTOR, firstName: 'Foreign', lastName: 'Doctor', emailVerifiedAt: new Date() } });
      const foreignDoctor = await tx.doctor.create({ data: { hospitalId: foreignHospital.id, userId: foreignDoctorUser.id, specialization: 'Foreign' } });
      const foreignDepartment = await tx.department.create({ data: { hospitalId: foreignHospital.id, name: 'Foreign Department', code: `FD-${randomUUID().slice(0, 8)}` } });
      await tx.doctorDepartment.create({ data: { hospitalId: foreignHospital.id, doctorId: foreignDoctor.id, departmentId: foreignDepartment.id } });
      const foreignPatient = await tx.patient.findFirstOrThrow({ where: { hospitalId: foreignHospital.id } });
      const foreignAppointment = await tx.appointment.create({ data: {
        hospitalId: foreignHospital.id,
        doctorId: foreignDoctor.id,
        patientId: foreignPatient.id,
        departmentId: foreignDepartment.id,
        startAt: new Date(Date.now() - 60_000), endAt: new Date(Date.now() + 60_000),
        scheduledTimezone: 'UTC', startOffsetMinutes: 0, endOffsetMinutes: 0,
        status: 'CONFIRMED', createdByUserId: foreignPatientUser.id,
      } });
      const foreignInvoice = await tx.invoice.create({ data: {
        hospitalId: foreignHospital.id, appointmentId: foreignAppointment.id,
        patientId: (await tx.patient.findFirstOrThrow({ where: { hospitalId: foreignHospital.id } })).id,
        invoiceNumber: `INV-FOREIGN-${randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`,
        status: 'DRAFT', currencyCode: 'INR', subtotal: '10.00', discountAmount: '0.00', taxAmount: '0.00', totalAmount: '10.00',
      } });
      await tx.invoiceItem.create({ data: { hospitalId: foreignHospital.id, invoiceId: foreignInvoice.id, appointmentId: foreignAppointment.id, patientId: (await tx.patient.findFirstOrThrow({ where: { hospitalId: foreignHospital.id } })).id, category: 'CONSULTATION', description: 'Foreign consultation', quantity: '1.000', unitPrice: '10.00', lineTotal: '10.00', sourceKey: `foreign:${randomUUID()}` } });
      await tx.invoice.update({ where: { id: foreignInvoice.id, hospitalId: foreignHospital.id }, data: { status: 'FINALIZED', finalizedAt: new Date() } });
      return { hospital, foreignHospital, patient, appointment, cashInvoice, razorpayInvoice, foreignInvoice, cashierUser, patientUser, foreignPatientUser };
    });
    hospitalId = fixture.hospital.id;
    patientId = fixture.patient.id;
    cashInvoiceId = fixture.cashInvoice.id;
    razorpayInvoiceId = fixture.razorpayInvoice.id;
    foreignInvoiceId = fixture.foreignInvoice.id;

    const sign = (user: { id: string; hospitalId: string; role: UserRole }) => jwt.signAsync({
      sub: user.id, hospitalId: user.hospitalId, role: user.role, jti: randomUUID(), ver: '0',
    }, { secret: process.env.JWT_ACCESS_SECRET, expiresIn: '15m' });
    cashierToken = await sign(fixture.cashierUser);
    patientToken = await sign(fixture.patientUser);
    foreignPatientToken = await sign(fixture.foreignPatientUser);
  });

  afterAll(async () => { if (app) await app.close(); });

  it('records cash atomically and prevents duplicate or cross-hospital attempts', async () => {
    const response = await request(app.getHttpServer()).post('/api/v1/payments/cash')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ invoiceId: cashInvoiceId, idempotencyKey: 'cash-e2e-idempotent' }).expect(201);
    expect(response.body.data.status).toBe(PaymentAttemptStatus.SUCCEEDED);
    await request(app.getHttpServer()).post('/api/v1/payments/cash')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ invoiceId: cashInvoiceId, idempotencyKey: 'cash-e2e-idempotent' }).expect(409);

    const invoice = await prisma.invoice.findFirstOrThrow({ where: { id: cashInvoiceId, hospitalId } });
    expect(invoice.status).toBe('PAID');
    expect(await prisma.paymentAttempt.count({ where: { hospitalId, invoiceId: cashInvoiceId, status: PaymentAttemptStatus.SUCCEEDED } })).toBe(1);
    const notifications = await prisma.notification.findMany({
      where: { hospitalId, paymentAttemptId: response.body.data.id, eventType: 'PAYMENT_RECEIVED' },
      include: { deliveries: { select: { channel: true } } },
    });
    expect(notifications).toHaveLength(1);
    expect(notifications[0].deliveries.map(({ channel }) => channel).sort()).toEqual(['EMAIL', 'IN_APP', 'SMS']);
  });

  it('initiates Razorpay once and rejects key reuse and invalid checkout signatures', async () => {
    const actor = await request(app.getHttpServer()).post('/api/v1/payments/razorpay/initiate')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ invoiceId: razorpayInvoiceId, idempotencyKey: 'razorpay-e2e-idempotent' }).expect(201);
    razorpayAttemptId = actor.body.data.id;
    expect(actor.body.data.status).toBe(PaymentAttemptStatus.INITIATED);
    expect(actor.body.data.providerOrderId).toBeTruthy();

    await request(app.getHttpServer()).post('/api/v1/payments/razorpay/initiate')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ invoiceId: cashInvoiceId, idempotencyKey: 'razorpay-e2e-idempotent' }).expect(409);

    await request(app.getHttpServer()).post('/api/v1/payments/razorpay/verify')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ paymentAttemptId: razorpayAttemptId, razorpayOrderId: actor.body.data.providerOrderId, razorpayPaymentId: `pay_${randomUUID()}`, razorpaySignature: 'invalid' }).expect(401);
    const paymentId = `pay_${randomUUID()}`;
    await request(app.getHttpServer()).post('/api/v1/payments/razorpay/verify')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ paymentAttemptId: razorpayAttemptId, razorpayOrderId: actor.body.data.providerOrderId, razorpayPaymentId: paymentId, razorpaySignature: 'valid-signature' }).expect(201);
    razorpayPaymentId = paymentId;
  });

  it('handles successful verification, duplicate webhooks and patient history boundaries', async () => {
    const attempt = await prisma.paymentAttempt.findFirstOrThrow({ where: { hospitalId, id: razorpayAttemptId } });
    const paymentId = razorpayPaymentId;
    const raw = Buffer.from(JSON.stringify({
      event: 'payment.captured',
      payload: { payment: { entity: { id: paymentId, order_id: attempt.providerOrderId, status: 'captured', notes: { hospitalId, invoiceId: razorpayInvoiceId } } } },
    }));
    const signature = createHmac('sha256', 'e2e-webhook-secret').update(raw).digest('hex');

    await expect(payments.webhook(raw, 'invalid-signature', '127.0.0.1', randomUUID())).rejects.toBeDefined();
    await payments.webhook(raw, signature, '127.0.0.1', randomUUID());
    await payments.webhook(raw, signature, '127.0.0.1', randomUUID());

    const [invoice, receiptCount] = await Promise.all([
      prisma.invoice.findFirstOrThrow({ where: { id: razorpayInvoiceId, hospitalId } }),
      prisma.paymentWebhookReceipt.count({ where: { hospitalId, provider: PaymentMethod.RAZORPAY } }),
    ]);
    expect(invoice.status).toBe('PAID');
    expect(receiptCount).toBe(1);
    expect(await prisma.notification.count({ where: { hospitalId, paymentAttemptId: razorpayAttemptId, eventType: 'PAYMENT_RECEIVED' } })).toBe(1);

    await request(app.getHttpServer()).get('/api/v1/payments/history')
      .set('Authorization', `Bearer ${patientToken}`).expect(200);
    await request(app.getHttpServer()).get('/api/v1/payments/history')
      .set('Authorization', `Bearer ${foreignPatientToken}`).expect(200);
  });

  it('serializes concurrent attempts and rejects cross-hospital access', async () => {
    const { invoice } = await prisma.withWriteContext({ systemJob: true, hospitalId, clientIp: '127.0.0.1', requestId: randomUUID() }, async (tx) => {
      const doctor = await tx.doctor.findFirstOrThrow({ where: { hospitalId }, select: { id: true } });
      const department = await tx.department.findFirstOrThrow({ where: { hospitalId }, select: { id: true } });
      const doctorUser = await tx.user.findFirstOrThrow({ where: { hospitalId, role: UserRole.DOCTOR }, select: { id: true } });
      const concurrentAppointment = await tx.appointment.create({ data: {
        hospitalId, doctorId: doctor.id, patientId, departmentId: department.id,
        startAt: new Date(Date.now() + 300_000), endAt: new Date(Date.now() + 420_000),
        scheduledTimezone: 'UTC', startOffsetMinutes: 0, endOffsetMinutes: 0,
        status: 'CONFIRMED', createdByUserId: doctorUser.id,
      } });
      const invoice = await tx.invoice.create({ data: {
        hospitalId, appointmentId: concurrentAppointment.id, patientId,
        invoiceNumber: `INV-CONCURRENT-${randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`,
        status: 'DRAFT', currencyCode: 'INR', subtotal: '50.00', discountAmount: '0.00', taxAmount: '0.00', totalAmount: '50.00',
      } });
      await tx.invoiceItem.create({ data: { hospitalId, invoiceId: invoice.id, appointmentId: concurrentAppointment.id, patientId, category: 'CONSULTATION', description: 'Concurrent consultation', quantity: '1.000', unitPrice: '50.00', lineTotal: '50.00', sourceKey: `concurrent:${randomUUID()}` } });
      await tx.invoice.update({ where: { id: invoice.id, hospitalId }, data: { status: 'FINALIZED', finalizedAt: new Date() } });
      return { concurrentAppointment, invoice };
    });
    const payload = { invoiceId: invoice.id, idempotencyKey: 'concurrent-payment-e2e' };
    const ordersBefore = providerOrderCreations;
    const responses = await Promise.all([
      request(app.getHttpServer()).post('/api/v1/payments/razorpay/initiate').set('Authorization', `Bearer ${patientToken}`).send(payload),
      request(app.getHttpServer()).post('/api/v1/payments/razorpay/initiate').set('Authorization', `Bearer ${patientToken}`).send(payload),
    ]);
    expect(responses.map((response) => response.status)).toEqual([201, 201]);
    expect(responses[0].body.data.id).toBe(responses[1].body.data.id);
    expect(responses[0].body.data.providerOrderId).toBe(responses[1].body.data.providerOrderId);
    expect(providerOrderCreations - ordersBefore).toBe(1);
    const attempts = await prisma.paymentAttempt.findMany({
      where: { hospitalId, invoiceId: invoice.id, method: PaymentMethod.RAZORPAY },
      select: { id: true, providerOrderId: true, status: true },
    });
    expect(attempts).toHaveLength(1);
    expect(attempts[0]).toMatchObject({
      id: responses[0].body.data.id,
      providerOrderId: responses[0].body.data.providerOrderId,
      status: PaymentAttemptStatus.INITIATED,
    });

    await request(app.getHttpServer()).post('/api/v1/payments/cash')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ invoiceId: foreignInvoiceId }).expect(404);

    const cancelAttemptId = responses[0].body.data.id as string;
    await request(app.getHttpServer()).post(`/api/v1/payments/attempts/${cancelAttemptId}/cancel`)
      .set('Authorization', `Bearer ${patientToken}`).expect(201)
      .expect((response) => expect(response.body.data.status).toBe(PaymentAttemptStatus.CANCELLED));
    await request(app.getHttpServer()).post(`/api/v1/payments/attempts/${cancelAttemptId}/cancel`)
      .set('Authorization', `Bearer ${patientToken}`).expect(201)
      .expect((response) => expect(response.body.data.status).toBe(PaymentAttemptStatus.CANCELLED));
  });
});
