import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NotificationChannel, NotificationEventType, PaymentAttemptStatus, PaymentMethod, Prisma, UserRole } from '@prisma/client';
import { randomUUID, createHash } from 'node:crypto';
import { AuthenticatedActor } from '../../common/auth-types';
import { TenantContextService } from '../../common/tenant-context.service';
import { PrismaService } from '../prisma/prisma.service';
import { CashPaymentDto, InitiatePaymentDto, VerifyRazorpayPaymentDto } from './payments.dto';
import { RazorpayGateway } from './gateways/razorpay.gateway';
import { NotificationsService } from '../notifications/notifications.service';
import { hospitalLocalDateBoundary } from '../analytics/analytics.period';

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly razorpay: RazorpayGateway,
    private readonly config: ConfigService,
    private readonly notifications: NotificationsService,
  ) {}

  private async assertInvoiceAccess(actor: AuthenticatedActor, tx: Prisma.TransactionClient, invoiceId: string) {
    const invoice = await tx.invoice.findFirst({ where: { id: invoiceId } });
    if (!invoice) throw new NotFoundException({ code: 'INVOICE_NOT_FOUND', message: 'Invoice was not found' });
    if (actor.role === UserRole.PATIENT) {
      const patient = await tx.patient.findFirst({ where: { userId: actor.userId }, select: { id: true } });
      if (!patient || patient.id !== invoice.patientId) throw new ForbiddenException({ code: 'PAYMENT_ACCESS_DENIED', message: 'Patients may only pay their own invoices' });
    }
    return invoice;
  }

  private lockIdempotencyKey(tx: Prisma.TransactionClient, hospitalId: string, method: PaymentMethod, key: string): Promise<unknown> {
    const lockKey = `${hospitalId}:${method}:${key}`;
    return tx.$queryRaw`SELECT 1 WHERE pg_advisory_xact_lock(hashtextextended(${lockKey}, 0::bigint)) IS NULL`;
  }

  private async recoverIdempotentAttempt(
    context: { userId: string; actorHospitalId: string; hospitalId: string; role: UserRole; clientIp: string; requestId: string },
    method: PaymentMethod,
    key: string,
    invoiceId: string,
    error: unknown,
  ) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;

    const existing = await this.prisma.withWriteContext(context, (tx) =>
      tx.paymentAttempt.findFirst({ where: { method, idempotencyKey: key } }),
    );
    if (!existing) throw error;
    if (existing.invoiceId !== invoiceId) {
      throw new ConflictException({ code: 'IDEMPOTENCY_KEY_REUSE', message: 'The idempotency key was used for a different invoice' });
    }
    return this.paymentResponse(existing);
  }

  async initiateRazorpay(actor: AuthenticatedActor, dto: InitiatePaymentDto, ip: string, requestId: string) {
    if (actor.role !== UserRole.PATIENT && actor.role !== UserRole.RECEPTIONIST && actor.role !== UserRole.ACCOUNTANT) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'This role may not initiate Razorpay payments' });
    const key = dto.idempotencyKey ?? randomUUID();
    const context = { userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp: ip, requestId };
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, ip, requestId, async () => {
      try {
        return await this.prisma.withWriteContext(context, async (tx) => {
        await this.lockIdempotencyKey(tx, actor.hospitalId, PaymentMethod.RAZORPAY, key);
        const initialInvoice = await this.assertInvoiceAccess(actor, tx, dto.invoiceId);
        await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${initialInvoice.id}::uuid AND "hospitalId" = ${actor.hospitalId}::uuid FOR UPDATE`;
        const invoice = await tx.invoice.findFirst({ where: { id: initialInvoice.id, hospitalId: actor.hospitalId } });
        if (!invoice) throw new NotFoundException({ code: 'INVOICE_NOT_FOUND', message: 'Invoice was not found' });
        if (invoice.status !== 'FINALIZED') throw new ConflictException({ code: 'INVOICE_NOT_PAYABLE', message: 'Only finalized invoices may be paid' });
        const existingSuccess = await tx.paymentAttempt.findFirst({ where: { invoiceId: invoice.id, status: PaymentAttemptStatus.SUCCEEDED } });
        if (existingSuccess) throw new ConflictException({ code: 'INVOICE_ALREADY_PAID', message: 'This invoice has already been paid' });
        const existing = await tx.paymentAttempt.findFirst({ where: { method: PaymentMethod.RAZORPAY, idempotencyKey: key } });
        if (existing) {
          if (existing.invoiceId !== invoice.id) throw new ConflictException({ code: 'IDEMPOTENCY_KEY_REUSE', message: 'The idempotency key was used for a different invoice' });
          return this.paymentResponse(existing);
        }
        const activeAttempt = await tx.paymentAttempt.findFirst({ where: { invoiceId: invoice.id, method: PaymentMethod.RAZORPAY, status: PaymentAttemptStatus.INITIATED }, orderBy: { createdAt: 'desc' } });
        if (activeAttempt) return this.paymentResponse(activeAttempt);

        const amountMinor = Math.round(Number(invoice.totalAmount) * 100);
        if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) throw new BadRequestException({ code: 'INVALID_INVOICE_AMOUNT', message: 'Invoice amount is invalid' });
        const order = await this.razorpay.createOrder(amountMinor, invoice.id, actor.hospitalId);
        const attempt = await tx.paymentAttempt.create({ data: {
          hospitalId: actor.hospitalId,
          invoiceId: invoice.id,
          method: PaymentMethod.RAZORPAY,
          status: PaymentAttemptStatus.INITIATED,
          amount: invoice.totalAmount,
          currencyCode: 'INR',
          providerAccountKey: this.config.get<string>('RAZORPAY_KEY_ID') ?? 'configured',
          providerOrderId: order.id,
          idempotencyKey: key,
          createdByUserId: actor.userId,
        } });
        await tx.auditLog.create({ data: { hospitalId: actor.hospitalId, actorUserId: actor.userId, action: 'CREATE', targetType: 'PaymentAttempt', targetId: attempt.id, ipAddress: ip, requestId, occurredAt: new Date() } });
        return this.paymentResponse(attempt);
        });
      } catch (error) {
        return this.recoverIdempotentAttempt(context, PaymentMethod.RAZORPAY, key, dto.invoiceId, error);
      }
    });
  }

  async verifyRazorpay(actor: AuthenticatedActor, dto: VerifyRazorpayPaymentDto, ip: string, requestId: string) {
    if (actor.role !== UserRole.PATIENT && actor.role !== UserRole.RECEPTIONIST && actor.role !== UserRole.ACCOUNTANT) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'This role may not verify Razorpay payments' });
    if (!this.razorpay.verifyPayment(dto.razorpayOrderId, dto.razorpayPaymentId, dto.razorpaySignature)) {
      throw new UnauthorizedException({ code: 'INVALID_RAZORPAY_SIGNATURE', message: 'Razorpay payment signature verification failed' });
    }
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, ip, requestId, () =>
      this.prisma.withWriteContext({ userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp: ip, requestId }, async (tx) => {
        const attempt = await tx.paymentAttempt.findFirst({ where: { id: dto.paymentAttemptId } });
        if (!attempt) throw new NotFoundException({ code: 'PAYMENT_ATTEMPT_NOT_FOUND', message: 'Payment attempt was not found' });
        await this.assertInvoiceAccess(actor, tx, attempt.invoiceId);
        if (attempt.providerOrderId !== dto.razorpayOrderId) throw new ConflictException({ code: 'RAZORPAY_ORDER_MISMATCH', message: 'Payment order does not match the attempt' });
        if (attempt.status === PaymentAttemptStatus.SUCCEEDED) {
          if (attempt.providerPaymentId !== dto.razorpayPaymentId) throw new ConflictException({ code: 'PAYMENT_ATTEMPT_ALREADY_SETTLED', message: 'A different provider payment already settled this attempt' });
          return this.paymentResponse(attempt);
        }
        if (attempt.status === PaymentAttemptStatus.FAILED || attempt.status === PaymentAttemptStatus.CANCELLED) throw new ConflictException({ code: 'PAYMENT_NOT_ACTIVE', message: 'The payment attempt is no longer active' });
        const updated = await this.markSucceeded(tx, attempt.id, dto.razorpayPaymentId, actor, ip, requestId);
        return this.paymentResponse(updated);
      }),
    );
  }

  async cash(actor: AuthenticatedActor, dto: CashPaymentDto, ip: string, requestId: string) {
    if (actor.role !== UserRole.ACCOUNTANT) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only Accountants may record cash payments' });
    const key = dto.idempotencyKey ?? randomUUID();
    const context = { userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp: ip, requestId };
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, ip, requestId, async () => {
      try {
        return await this.prisma.withWriteContext(context, async (tx) => {
        await this.lockIdempotencyKey(tx, actor.hospitalId, PaymentMethod.CASH, key);
        const initialInvoice = await tx.invoice.findFirst({ where: { id: dto.invoiceId } });
        if (!initialInvoice) throw new NotFoundException({ code: 'INVOICE_NOT_FOUND', message: 'Invoice was not found' });
        await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${initialInvoice.id}::uuid AND "hospitalId" = ${actor.hospitalId}::uuid FOR UPDATE`;
        const invoice = await tx.invoice.findFirst({ where: { id: initialInvoice.id, hospitalId: actor.hospitalId } });
        if (!invoice) throw new NotFoundException({ code: 'INVOICE_NOT_FOUND', message: 'Invoice was not found' });
        if (invoice.status !== 'FINALIZED') throw new ConflictException({ code: 'INVOICE_NOT_PAYABLE', message: 'Only finalized invoices may be paid' });
        const existingSuccess = await tx.paymentAttempt.findFirst({ where: { invoiceId: invoice.id, status: PaymentAttemptStatus.SUCCEEDED } });
        if (existingSuccess) throw new ConflictException({ code: 'INVOICE_ALREADY_PAID', message: 'This invoice has already been paid' });
        const existing = await tx.paymentAttempt.findFirst({ where: { method: PaymentMethod.CASH, idempotencyKey: key } });
        if (existing) {
          if (existing.invoiceId !== invoice.id) throw new ConflictException({ code: 'IDEMPOTENCY_KEY_REUSE', message: 'The idempotency key was used for a different invoice' });
          return this.paymentResponse(existing);
        }
        const attempt = await tx.paymentAttempt.create({ data: {
          hospitalId: actor.hospitalId,
          invoiceId: invoice.id,
          method: PaymentMethod.CASH,
          status: PaymentAttemptStatus.SUCCEEDED,
          amount: invoice.totalAmount,
          currencyCode: 'INR',
          idempotencyKey: key,
          createdByUserId: actor.userId,
          receiptNote: dto.receiptNote?.trim() || null,
          verifiedAt: new Date(),
        } });
        await tx.invoice.update({ where: { id: invoice.id }, data: { status: 'PAID', paidAt: new Date() } });
        await tx.auditLog.create({ data: { hospitalId: actor.hospitalId, actorUserId: actor.userId, action: 'UPDATE', targetType: 'PaymentAttempt', targetId: attempt.id, ipAddress: ip, requestId, occurredAt: new Date() } });
        const patient = await tx.patient.findFirst({ where: { hospitalId: actor.hospitalId, id: invoice.patientId }, select: { userId: true } });
        if (patient) await this.notifications.createEvent(tx, {
          hospitalId: actor.hospitalId,
          recipientUserId: patient.userId,
          eventType: NotificationEventType.PAYMENT_RECEIVED,
          idempotencyKey: `payment:${attempt.id}:received`,
          paymentAttemptId: attempt.id,
          channels: [NotificationChannel.EMAIL, NotificationChannel.SMS, NotificationChannel.IN_APP],
        });
        return this.paymentResponse(attempt);
        });
      } catch (error) {
        return this.recoverIdempotentAttempt(context, PaymentMethod.CASH, key, dto.invoiceId, error);
      }
    });
  }

  async cancel(actor: AuthenticatedActor, attemptId: string, ip: string, requestId: string) {
    if (actor.role !== UserRole.PATIENT && actor.role !== UserRole.RECEPTIONIST && actor.role !== UserRole.ACCOUNTANT) {
      throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'This role may not cancel payment attempts' });
    }
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, ip, requestId, () =>
      this.prisma.withWriteContext({ userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp: ip, requestId }, async (tx) => {
        const attempt = await tx.paymentAttempt.findFirst({ where: { id: attemptId } });
        if (!attempt) throw new NotFoundException({ code: 'PAYMENT_ATTEMPT_NOT_FOUND', message: 'Payment attempt was not found' });
        await tx.$queryRaw`SELECT id FROM "PaymentAttempt" WHERE id = ${attempt.id}::uuid AND "hospitalId" = ${actor.hospitalId}::uuid FOR UPDATE`;
        const current = await tx.paymentAttempt.findFirst({ where: { id: attempt.id, hospitalId: actor.hospitalId } });
        if (!current) throw new NotFoundException({ code: 'PAYMENT_ATTEMPT_NOT_FOUND', message: 'Payment attempt was not found' });
        await this.assertInvoiceAccess(actor, tx, current.invoiceId);
        if (current.status === PaymentAttemptStatus.SUCCEEDED) throw new ConflictException({ code: 'PAYMENT_ALREADY_SUCCEEDED', message: 'A successful payment attempt cannot be cancelled' });
        if (current.status === PaymentAttemptStatus.CANCELLED) return this.paymentResponse(current);
        if (current.status !== PaymentAttemptStatus.INITIATED) throw new ConflictException({ code: 'PAYMENT_NOT_CANCELLABLE', message: 'Only initiated payment attempts may be cancelled' });
        const updated = await tx.paymentAttempt.update({ where: { id: current.id }, data: { status: PaymentAttemptStatus.CANCELLED } });
        await tx.auditLog.create({ data: { hospitalId: actor.hospitalId, actorUserId: actor.userId, action: 'UPDATE', targetType: 'PaymentAttempt', targetId: current.id, ipAddress: ip, requestId, occurredAt: new Date() } });
        return this.paymentResponse(updated);
      }),
    );
  }

  async razorpayConfig(actor: AuthenticatedActor) {
    if (actor.role !== UserRole.PATIENT && actor.role !== UserRole.RECEPTIONIST && actor.role !== UserRole.ACCOUNTANT && actor.role !== UserRole.HOSPITAL_ADMIN) {
      throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'This role may not access Razorpay configuration' });
    }
    const keyId = this.config.get<string>('RAZORPAY_KEY_ID');
    const keySecret = this.config.get<string>('RAZORPAY_KEY_SECRET');
    const configured = Boolean(keyId && keySecret);
    return { keyId: configured ? keyId! : null, currency: 'INR', configured };
  }

  async webhook(rawBody: Buffer, signature: string, ip: string, requestId: string, providerEventId?: string) {
    if (!this.razorpay.verifyWebhook(rawBody, signature)) throw new UnauthorizedException({ code: 'INVALID_RAZORPAY_WEBHOOK_SIGNATURE', message: 'Webhook signature verification failed' });
    let event: { event?: string; payload?: { payment?: { entity?: Record<string, unknown> } } };
    try {
      event = JSON.parse(rawBody.toString('utf8')) as typeof event;
    } catch {
      throw new BadRequestException({ code: 'INVALID_RAZORPAY_EVENT', message: 'Webhook body is not valid JSON' });
    }
    const entity = event.payload?.payment?.entity as { id?: string; order_id?: string; status?: string; amount?: number; currency?: string; notes?: { hospitalId?: string; invoiceId?: string } } | undefined;
    if (providerEventId && providerEventId.length > 160) throw new BadRequestException({ code: 'INVALID_RAZORPAY_EVENT_ID', message: 'Webhook event ID exceeds the supported length' });
    const eventId = providerEventId?.trim() || `${event.event ?? 'unknown'}:${entity?.id ?? createHash('sha256').update(rawBody).digest('hex')}`;
    const providerAccountKey = this.config.get<string>('RAZORPAY_KEY_ID') ?? 'configured';
    if (!entity) throw new BadRequestException({ code: 'INVALID_RAZORPAY_EVENT', message: 'Razorpay event has no payment entity' });
    if (!entity.id && !entity.order_id) throw new BadRequestException({ code: 'INVALID_RAZORPAY_EVENT', message: 'Razorpay event has no payment or order identifier' });
    const hospitalId = entity.notes?.hospitalId;
    if (!hospitalId) throw new BadRequestException({ code: 'RAZORPAY_TENANT_MISSING', message: 'Webhook payment entity is missing tenant context' });
    const attemptMatch: Prisma.PaymentAttemptWhereInput[] = [];
    if (entity.id) attemptMatch.push({ providerPaymentId: entity.id });
    if (entity.order_id) attemptMatch.push({ providerOrderId: entity.order_id });
    return this.tenantContext.runAsHospital({ userId: '', hospitalId, role: UserRole.SUPER_ADMIN, tokenId: '', tokenVersion: '', tokenExpiresAt: 0, email: '', firstName: '', lastName: '', canApproveLabReports: false }, hospitalId, ip, requestId, () =>
      this.prisma.withWriteContext({ systemJob: true, hospitalId, actorHospitalId: hospitalId, clientIp: ip, requestId }, async (tx) => {
        const receipt = await tx.paymentWebhookReceipt.findFirst({ where: { provider: PaymentMethod.RAZORPAY, providerAccountKey, providerEventId: eventId } });
        if (receipt) return { received: true, duplicate: true };
        const attempt = await tx.paymentAttempt.findFirst({ where: { hospitalId, method: PaymentMethod.RAZORPAY, OR: attemptMatch } });
        try {
          await tx.paymentWebhookReceipt.create({ data: {
            hospitalId,
            paymentAttemptId: attempt?.id ?? null,
            provider: PaymentMethod.RAZORPAY,
            providerAccountKey,
            providerEventId: eventId,
            signatureVerified: true,
            receivedAt: new Date(),
            processedAt: new Date(),
            processingResult: event.event ?? 'unknown',
            rawBodySha256: createHash('sha256').update(rawBody).digest('hex'),
          } });
        } catch (error) {
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
            return { received: true, duplicate: true };
          }
          throw error;
        }
        if (!attempt) return { received: true, duplicate: false, matched: false };
        if ((entity.notes?.invoiceId && entity.notes.invoiceId !== attempt.invoiceId) || (entity.order_id && attempt.providerOrderId && entity.order_id !== attempt.providerOrderId)) {
          throw new ConflictException({ code: 'RAZORPAY_ATTEMPT_MISMATCH', message: 'Webhook invoice or order does not match the payment attempt' });
        }
        if (event.event === 'payment.captured' || entity.status === 'captured') {
          const expectedMinor = Math.round(Number(attempt.amount) * 100);
          if (!entity.id || !Number.isSafeInteger(entity.amount) || entity.amount !== expectedMinor || entity.currency !== attempt.currencyCode) {
            throw new ConflictException({ code: 'RAZORPAY_AMOUNT_MISMATCH', message: 'Captured payment amount or currency does not match the invoice' });
          }
          await this.markSucceeded(tx, attempt.id, entity.id, { userId: '00000000-0000-0000-0000-000000000000', hospitalId, role: UserRole.SUPER_ADMIN, tokenId: '', tokenVersion: '', tokenExpiresAt: 0, email: '', firstName: '', lastName: '', canApproveLabReports: false }, ip, requestId);
        }
        if (event.event === 'payment.failed' || entity.status === 'failed') {
          await tx.$queryRaw`SELECT id FROM "PaymentAttempt" WHERE id = ${attempt.id}::uuid AND "hospitalId" = ${hospitalId}::uuid FOR UPDATE`;
          const current = await tx.paymentAttempt.findFirst({ where: { id: attempt.id, hospitalId } });
          if (current?.status === PaymentAttemptStatus.INITIATED) {
            await tx.paymentAttempt.update({ where: { id: attempt.id }, data: { status: PaymentAttemptStatus.FAILED, providerPaymentId: entity.id ?? current.providerPaymentId, failureCode: 'PAYMENT_FAILED' } });
            await tx.auditLog.create({ data: { hospitalId, actorUserId: null, action: 'UPDATE', targetType: 'PaymentAttempt', targetId: attempt.id, ipAddress: ip, requestId, occurredAt: new Date() } });
          }
        }
        return { received: true, duplicate: false, matched: true };
      }),
    );
  }

  async history(actor: AuthenticatedActor, query: { page?: number; pageSize?: number; from?: string; to?: string; status?: PaymentAttemptStatus; method?: PaymentMethod } | undefined, ip: string, requestId: string) {
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, ip, requestId, async () => {
      const where: Prisma.PaymentAttemptWhereInput = { hospitalId: actor.hospitalId };
      if (actor.role === UserRole.PATIENT) {
        const patient = await this.prisma.patient.findFirst({ where: { userId: actor.userId }, select: { id: true } });
        if (!patient) return { items: [], total: 0, page: 1, pageSize: 20 };
        where.invoice = { patientId: patient.id };
      } else if (actor.role !== UserRole.ACCOUNTANT && actor.role !== UserRole.HOSPITAL_ADMIN && actor.role !== UserRole.SUPER_ADMIN && actor.role !== UserRole.RECEPTIONIST) {
        throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'This role may not access payment history' });
      }
      if (query?.status) where.status = query.status;
      if (query?.method) where.method = query.method;
      if (query?.from || query?.to) {
        const hospital = await this.prisma.hospital.findUnique({ where: { id: actor.hospitalId }, select: { timezone: true } });
        if (!hospital) throw new NotFoundException({ code: 'HOSPITAL_NOT_FOUND', message: 'Hospital was not found' });
        if (query.from && query.to && query.from > query.to) throw new BadRequestException({ code: 'INVALID_REPORT_DATE_RANGE', message: 'Report dates must form a valid increasing range' });
        const start = query.from ? hospitalLocalDateBoundary(query.from, hospital.timezone) : undefined;
        let endExclusive: Date | undefined;
        if (query.to) {
          const next = new Date(`${query.to}T00:00:00.000Z`);
          next.setUTCDate(next.getUTCDate() + 1);
          const nextDate = `${String(next.getUTCFullYear()).padStart(4, '0')}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(next.getUTCDate()).padStart(2, '0')}`;
          endExclusive = hospitalLocalDateBoundary(nextDate, hospital.timezone);
        }
        where.createdAt = { ...(start ? { gte: start } : {}), ...(endExclusive ? { lt: endExclusive } : {}) };
      }
      const page = query?.page && query.page > 0 ? Number(query.page) : 1;
      const pageSize = query?.pageSize && query.pageSize > 0 ? Math.min(Number(query.pageSize), 100) : 20;

      const [total, items] = await Promise.all([
        this.prisma.paymentAttempt.count({ where }),
        this.prisma.paymentAttempt.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip: (page - 1) * pageSize,
          take: pageSize,
          include: { invoice: { select: { id: true, invoiceNumber: true, status: true, patientId: true } } },
        }),
      ]);

      return {
        items,
        total,
        page,
        pageSize,
      };
    });
  }

  private async markSucceeded(tx: Prisma.TransactionClient, attemptId: string, providerPaymentId: string, actor: AuthenticatedActor, ip: string, requestId: string) {
    const initial = await tx.paymentAttempt.findFirst({ where: { id: attemptId } });
    if (!initial) throw new NotFoundException({ code: 'PAYMENT_ATTEMPT_NOT_FOUND', message: 'Payment attempt was not found' });
    await tx.$queryRaw`SELECT id FROM "PaymentAttempt" WHERE id = ${attemptId}::uuid AND "hospitalId" = ${initial.hospitalId}::uuid FOR UPDATE`;
    const attempt = await tx.paymentAttempt.findFirst({ where: { id: attemptId, hospitalId: initial.hospitalId } });
    if (!attempt) throw new NotFoundException({ code: 'PAYMENT_ATTEMPT_NOT_FOUND', message: 'Payment attempt was not found' });
    await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${attempt.invoiceId}::uuid AND "hospitalId" = ${attempt.hospitalId}::uuid FOR UPDATE`;
    if (attempt.status === PaymentAttemptStatus.SUCCEEDED) {
      if (attempt.providerPaymentId !== providerPaymentId) throw new ConflictException({ code: 'PAYMENT_ATTEMPT_ALREADY_SETTLED', message: 'A different provider payment already settled this attempt' });
      return attempt;
    }
    const invoice = await tx.invoice.findFirst({ where: { id: attempt.invoiceId } });
    if (!invoice) throw new NotFoundException({ code: 'INVOICE_NOT_FOUND', message: 'Invoice was not found' });
    if (invoice.status === 'PAID') throw new ConflictException({ code: 'INVOICE_ALREADY_PAID', message: 'This invoice has already been paid' });
    const updated = await tx.paymentAttempt.update({ where: { id: attemptId }, data: { status: PaymentAttemptStatus.SUCCEEDED, providerPaymentId, verifiedAt: new Date() } });
    await tx.invoice.update({ where: { id: invoice.id }, data: { status: 'PAID', paidAt: new Date() } });
    const isWebhookActor = actor.userId === '00000000-0000-0000-0000-000000000000';
    await tx.auditLog.create({ data: { hospitalId: actor.hospitalId, actorUserId: isWebhookActor ? null : actor.userId, action: 'UPDATE', targetType: 'PaymentAttempt', targetId: attemptId, ipAddress: ip, requestId, occurredAt: new Date() } });
    const patient = await tx.patient.findFirst({ where: { hospitalId: attempt.hospitalId, id: invoice.patientId }, select: { userId: true } });
    if (patient) await this.notifications.createEvent(tx, {
      hospitalId: attempt.hospitalId,
      recipientUserId: patient.userId,
      eventType: NotificationEventType.PAYMENT_RECEIVED,
      idempotencyKey: `payment:${attempt.id}:received`,
      paymentAttemptId: attempt.id,
      channels: [NotificationChannel.EMAIL, NotificationChannel.SMS, NotificationChannel.IN_APP],
    });
    return updated;
  }

  private paymentResponse(attempt: { id: string; invoiceId: string; method: PaymentMethod; status: PaymentAttemptStatus; amount: Prisma.Decimal; currencyCode: string; providerOrderId?: string | null; providerPaymentId?: string | null; receiptNote?: string | null; createdAt?: Date }) {
    return { id: attempt.id, invoiceId: attempt.invoiceId, method: attempt.method, status: attempt.status, amount: attempt.amount, currencyCode: attempt.currencyCode, providerOrderId: attempt.providerOrderId ?? null, providerPaymentId: attempt.providerPaymentId ?? null, receiptNote: attempt.receiptNote ?? null, initiatedAt: attempt.createdAt ?? null };
  }
}
