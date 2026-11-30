import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InvoiceStatus, NotificationChannel, NotificationEventType, Prisma, UserRole } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuthenticatedActor } from '../../common/auth-types';
import { TenantContextService } from '../../common/tenant-context.service';
import { PrismaService } from '../prisma/prisma.service';
import { AddInvoiceItemsDto, CreateInvoiceDto, InvoiceListQueryDto } from './billing.dto';
import { NotificationsService } from '../notifications/notifications.service';
import { hospitalLocalDateBoundary } from '../analytics/analytics.period';

function decimalToCents(value: string): number {
  const [whole, fraction = ''] = value.split('.');
  const cents = Number(whole) * 100 + Number((fraction + '00').slice(0, 2));
  if (!Number.isSafeInteger(cents)) throw new BadRequestException({ code: 'INVALID_AMOUNT', message: 'Amount is outside the supported currency range' });
  return cents;
}

function quantityToThousandths(value: string): number {
  const [whole, fraction = ''] = value.split('.');
  const result = Number(whole) * 1000 + Number((fraction + '000').slice(0, 3));
  if (!Number.isSafeInteger(result) || result <= 0) throw new BadRequestException({ code: 'INVALID_QUANTITY', message: 'Quantity must be positive' });
  return result;
}

function centsToDecimal(cents: number): Prisma.Decimal {
  return new Prisma.Decimal(`${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`);
}

@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly notifications: NotificationsService,
  ) {}

  private assertStaff(actor: AuthenticatedActor): void {
    if (actor.role !== UserRole.RECEPTIONIST && actor.role !== UserRole.ACCOUNTANT && actor.role !== UserRole.HOSPITAL_ADMIN && actor.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'This role is not authorized for this billing operation' });
    }
  }

  private invoiceNumber(year: number): string {
    return `INV-${year}-${randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`;
  }

  async create(actor: AuthenticatedActor, dto: CreateInvoiceDto, ip: string, requestId: string) {
    if (actor.role !== UserRole.RECEPTIONIST && actor.role !== UserRole.ACCOUNTANT) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only Receptionists and Accountants may create invoices' });
    if (decimalToCents(dto.discountAmount) !== 0 || decimalToCents(dto.taxAmount) !== 0) {
      throw new BadRequestException({ code: 'OWNER_DECISION_REQUIRED', message: 'Non-zero discounts and taxes require an approved billing policy' });
    }
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, ip, requestId, () =>
      this.prisma.withWriteContext({ userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp: ip, requestId }, async (tx) => {
        const appointment = await tx.appointment.findFirst({ where: { id: dto.appointmentId, patientId: dto.patientId }, include: { department: true } });
        if (!appointment) throw new NotFoundException({ code: 'APPOINTMENT_NOT_FOUND', message: 'The appointment and patient context was not found' });
        const existing = await tx.invoice.findFirst({ where: { appointmentId: dto.appointmentId, patientId: dto.patientId } });
        if (existing) throw new ConflictException({ code: 'INVOICE_ALREADY_EXISTS', message: 'This appointment already has an invoice' });

        const year = new Date().getUTCFullYear();
        let subtotalCents = 0;
        const invoice = await tx.invoice.create({ data: {
          id: randomUUID(),
          hospitalId: actor.hospitalId,
          appointmentId: dto.appointmentId,
          patientId: dto.patientId,
          invoiceNumber: this.invoiceNumber(year),
          status: InvoiceStatus.DRAFT,
          currencyCode: 'INR',
          subtotal: centsToDecimal(0),
          discountAmount: centsToDecimal(0),
          taxAmount: centsToDecimal(0),
          totalAmount: centsToDecimal(0),
        } }).catch((error) => {
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException({ code: 'INVOICE_CONFLICT', message: 'Invoice creation conflicted; retry with a new idempotent request' });
          throw error;
        });
        const keys = new Set<string>();
        for (const item of dto.items) {
          if (item.category === 'PHARMACY') throw new BadRequestException({ code: 'PHARMACY_INVOICE_SOURCE', message: 'Pharmacy charges are created only by the Pharmacy dispensing transaction' });
          if (item.sourceKey) {
            if (keys.has(item.sourceKey)) throw new ConflictException({ code: 'DUPLICATE_INVOICE_LINE', message: 'Duplicate invoice source keys are not allowed' });
            keys.add(item.sourceKey);
            const duplicate = await tx.invoiceItem.findFirst({ where: { sourceKey: item.sourceKey } });
            if (duplicate) throw new ConflictException({ code: 'DUPLICATE_CHARGE', message: 'This source has already been billed' });
          }

          let unitCents: number;
          let description = item.description?.trim() || '';
          if (item.category === 'CONSULTATION') {
            unitCents = decimalToCents(String(Number(appointment.department.consultationFee)));
            description = description || `Consultation - ${appointment.department.name}`;
          } else if (item.category === 'LAB') {
            if (!item.sourceId) throw new BadRequestException({ code: 'LAB_TEST_REQUIRED', message: 'A LabOrderTest ID is required for laboratory charges' });
            const alreadyBilled = await tx.invoiceItem.findFirst({ where: { labOrderTestId: item.sourceId } });
            if (alreadyBilled) throw new ConflictException({ code: 'DUPLICATE_CHARGE', message: 'This laboratory order test has already been billed' });
            const orderTest = await tx.labOrderTest.findFirst({ where: { id: item.sourceId, appointmentId: dto.appointmentId, patientId: dto.patientId }, include: { labTest: true } });
            if (!orderTest || !orderTest.labTest.isActive) throw new NotFoundException({ code: 'LAB_TEST_NOT_FOUND', message: 'The laboratory order test was not found' });
            unitCents = decimalToCents(String(orderTest.labTest.price));
            description = description || orderTest.labTest.name;
          } else if (item.category === 'ROOM' || item.category === 'PROCEDURE' || item.category === 'OTHER') {
            if (!item.unitPrice) throw new BadRequestException({ code: 'UNIT_PRICE_REQUIRED', message: 'Manual charges require a server-validated unit price' });
            unitCents = decimalToCents(item.unitPrice);
            if (!description) throw new BadRequestException({ code: 'DESCRIPTION_REQUIRED', message: 'Manual charges require a description' });
          } else {
            throw new BadRequestException({ code: 'UNSUPPORTED_INVOICE_CATEGORY', message: 'This invoice category cannot be created here' });
          }

          const quantityThousandths = quantityToThousandths(item.quantity);
          const lineCents = Math.round((unitCents * quantityThousandths) / 1000);
          if (!Number.isSafeInteger(lineCents)) throw new BadRequestException({ code: 'INVALID_AMOUNT', message: 'The calculated line amount is invalid' });
          subtotalCents += lineCents;
          if (!Number.isSafeInteger(subtotalCents)) throw new BadRequestException({ code: 'INVALID_AMOUNT', message: 'The invoice total is outside the supported amount range' });
          await tx.invoiceItem.create({ data: {
            hospitalId: actor.hospitalId,
            invoiceId: invoice.id,
            appointmentId: dto.appointmentId,
            patientId: dto.patientId,
            sourceKey: item.sourceKey ?? null,
            category: item.category,
            description,
            quantity: new Prisma.Decimal(quantityThousandths / 1000),
            unitPrice: centsToDecimal(unitCents),
            lineTotal: centsToDecimal(lineCents),
            labOrderTestId: item.category === 'LAB' ? item.sourceId ?? null : null,
          } }).catch((error) => {
            if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException({ code: 'DUPLICATE_CHARGE', message: 'This invoice line source has already been billed' });
            throw error;
          });
        }
        const totalCents = subtotalCents;
        await tx.invoice.update({ where: { id: invoice.id }, data: { subtotal: centsToDecimal(subtotalCents), totalAmount: centsToDecimal(totalCents) } });
        await tx.auditLog.create({ data: { hospitalId: actor.hospitalId, actorUserId: actor.userId, action: 'CREATE', targetType: 'Invoice', targetId: invoice.id, ipAddress: ip, requestId, occurredAt: new Date() } });
        return tx.invoice.findFirst({ where: { id: invoice.id }, include: { items: true, paymentAttempts: true } });
      }),
    );
  }

  async addItems(actor: AuthenticatedActor, id: string, dto: AddInvoiceItemsDto, ip: string, requestId: string) {
    if (actor.role !== UserRole.RECEPTIONIST && actor.role !== UserRole.ACCOUNTANT) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only Receptionists and Accountants may add invoice items' });
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, ip, requestId, () =>
      this.prisma.withWriteContext({ userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp: ip, requestId }, async (tx) => {
        const initial = await tx.invoice.findFirst({ where: { id } });
        if (!initial) throw new NotFoundException({ code: 'INVOICE_NOT_FOUND', message: 'Invoice was not found' });
        await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${id}::uuid AND "hospitalId" = ${actor.hospitalId}::uuid FOR UPDATE`;
        const invoice = await tx.invoice.findFirst({ where: { id, hospitalId: actor.hospitalId } });
        if (!invoice) throw new NotFoundException({ code: 'INVOICE_NOT_FOUND', message: 'Invoice was not found' });
        if (invoice.status !== InvoiceStatus.DRAFT) throw new ConflictException({ code: 'INVOICE_NOT_DRAFT', message: 'Items may only be added to a draft invoice' });
        const appointment = await tx.appointment.findFirst({ where: { id: invoice.appointmentId, patientId: invoice.patientId }, include: { department: true } });
        if (!appointment) throw new NotFoundException({ code: 'APPOINTMENT_NOT_FOUND', message: 'Invoice appointment was not found' });
        const sourceKeys = new Set<string>();
        for (const item of dto.items) {
          if (item.category === 'PHARMACY') throw new BadRequestException({ code: 'PHARMACY_INVOICE_SOURCE', message: 'Pharmacy charges are created only by the Pharmacy dispensing transaction' });
          if (item.sourceKey) {
            if (sourceKeys.has(item.sourceKey) || await tx.invoiceItem.findFirst({ where: { sourceKey: item.sourceKey } })) throw new ConflictException({ code: 'DUPLICATE_CHARGE', message: 'This invoice line source has already been billed' });
            sourceKeys.add(item.sourceKey);
          }
          let unitCents: number;
          let description = item.description?.trim() || '';
          if (item.category === 'CONSULTATION') {
            unitCents = decimalToCents(String(Number(appointment.department.consultationFee)));
            description ||= `Consultation - ${appointment.department.name}`;
          } else if (item.category === 'LAB') {
            if (!item.sourceId) throw new BadRequestException({ code: 'LAB_TEST_REQUIRED', message: 'A LabOrderTest ID is required for laboratory charges' });
            if (await tx.invoiceItem.findFirst({ where: { labOrderTestId: item.sourceId } })) throw new ConflictException({ code: 'DUPLICATE_CHARGE', message: 'This laboratory order test has already been billed' });
            const orderTest = await tx.labOrderTest.findFirst({ where: { id: item.sourceId, appointmentId: invoice.appointmentId, patientId: invoice.patientId }, include: { labTest: true } });
            if (!orderTest || !orderTest.labTest.isActive) throw new NotFoundException({ code: 'LAB_TEST_NOT_FOUND', message: 'The laboratory order test was not found' });
            unitCents = decimalToCents(String(orderTest.labTest.price));
            description ||= orderTest.labTest.name;
          } else if (item.category === 'ROOM' || item.category === 'PROCEDURE' || item.category === 'OTHER') {
            if (!item.unitPrice) throw new BadRequestException({ code: 'UNIT_PRICE_REQUIRED', message: 'Manual charges require a server-validated unit price' });
            unitCents = decimalToCents(item.unitPrice);
            if (!description) throw new BadRequestException({ code: 'DESCRIPTION_REQUIRED', message: 'Manual charges require a description' });
          } else {
            throw new BadRequestException({ code: 'UNSUPPORTED_INVOICE_CATEGORY', message: 'This invoice category cannot be added here' });
          }
          const quantityThousandths = quantityToThousandths(item.quantity);
          const lineCents = Math.round((unitCents * quantityThousandths) / 1000);
          if (!Number.isSafeInteger(lineCents)) throw new BadRequestException({ code: 'INVALID_AMOUNT', message: 'The calculated line amount is invalid' });
          await tx.invoiceItem.create({ data: {
            hospitalId: actor.hospitalId,
            invoiceId: invoice.id,
            appointmentId: invoice.appointmentId,
            patientId: invoice.patientId,
            sourceKey: item.sourceKey ?? null,
            category: item.category,
            description,
            quantity: new Prisma.Decimal(quantityThousandths / 1000),
            unitPrice: centsToDecimal(unitCents),
            lineTotal: centsToDecimal(lineCents),
            labOrderTestId: item.category === 'LAB' ? item.sourceId ?? null : null,
          } }).catch((error) => {
            if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException({ code: 'DUPLICATE_CHARGE', message: 'This invoice line source has already been billed' });
            throw error;
          });
        }
        const items = await tx.invoiceItem.findMany({ where: { invoiceId: invoice.id }, select: { lineTotal: true } });
        const subtotal = items.reduce((total, item) => {
          const next = total + decimalToCents(String(item.lineTotal));
          if (!Number.isSafeInteger(next)) throw new BadRequestException({ code: 'INVALID_AMOUNT', message: 'The invoice total is outside the supported amount range' });
          return next;
        }, 0);
        const updated = await tx.invoice.update({ where: { id: invoice.id }, data: { subtotal: centsToDecimal(subtotal), totalAmount: centsToDecimal(subtotal) } });
        await tx.auditLog.create({ data: { hospitalId: actor.hospitalId, actorUserId: actor.userId, action: 'UPDATE', targetType: 'Invoice', targetId: invoice.id, ipAddress: ip, requestId, occurredAt: new Date() } });
        return tx.invoice.findFirst({ where: { id: updated.id }, include: { items: true, paymentAttempts: true } });
      }),
    );
  }

  async list(actor: AuthenticatedActor, query: InvoiceListQueryDto, ip: string, requestId: string) {
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, ip, requestId, () => {
      const where: Prisma.InvoiceWhereInput = {};
      if (query.status) where.status = query.status;
      if (query.appointmentId) where.appointmentId = query.appointmentId;
      if (actor.role === UserRole.PATIENT) {
        return this.prisma.patient.findFirst({ where: { userId: actor.userId }, select: { id: true } }).then((patient) => {
          if (!patient) return { items: [], page: query.page, pageSize: query.pageSize, total: 0 };
          where.patientId = patient.id;
          if (query.patientId && query.patientId !== patient.id) throw new ForbiddenException({ code: 'INVOICE_ACCESS_DENIED', message: 'Patients may only access their own invoices' });
          return this.listInTenant(actor, where, query);
        });
      }
      if (query.patientId) where.patientId = query.patientId;
      if (actor.role === UserRole.DOCTOR) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Doctors may use invoice detail endpoints only for assigned encounters' });
      this.assertStaff(actor);
      return this.listInTenant(actor, where, query);
    });
  }

  private async listInTenant(actor: AuthenticatedActor, where: Prisma.InvoiceWhereInput, query: InvoiceListQueryDto) {
    if (query.search?.trim()) where.invoiceNumber = { contains: query.search.trim(), mode: 'insensitive' };
    if (query.from || query.to) {
      const hospital = await this.prisma.hospital.findUnique({ where: { id: actor.hospitalId }, select: { timezone: true } });
      if (!hospital) throw new NotFoundException({ code: 'HOSPITAL_NOT_FOUND', message: 'Hospital was not found' });
      const start = query.from ? (/^\d{4}-\d{2}-\d{2}$/.test(query.from) ? hospitalLocalDateBoundary(query.from, hospital.timezone) : new Date(query.from)) : undefined;
      const endExclusive = query.to && /^\d{4}-\d{2}-\d{2}$/.test(query.to) ? hospitalLocalDateBoundary(query.to, hospital.timezone) : undefined;
      const end = query.to && !endExclusive ? new Date(query.to) : undefined;
      if ((start && !Number.isFinite(start.getTime())) || (end && !Number.isFinite(end.getTime())) || (start && end && start > end) || (start && endExclusive && start >= endExclusive)) throw new BadRequestException({ code: 'INVALID_REPORT_DATE_RANGE', message: 'Report dates must form a valid increasing range' });
      where.createdAt = { ...(start ? { gte: start } : {}), ...(endExclusive ? { lt: endExclusive } : {}), ...(end ? { lte: end } : {}) };
    }
    const [total, items] = await Promise.all([
      this.prisma.invoice.count({ where }),
      this.prisma.invoice.findMany({ where, include: { items: true, paymentAttempts: true }, orderBy: { createdAt: 'desc' }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
    ]);
    return { items, page: query.page, pageSize: query.pageSize, total };
  }

  async get(actor: AuthenticatedActor, id: string, ip: string, requestId: string) {
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, ip, requestId, async () => {
      const invoice = await this.prisma.invoice.findFirst({ where: { id }, include: { items: true, paymentAttempts: true } });
      if (!invoice) throw new NotFoundException({ code: 'INVOICE_NOT_FOUND', message: 'Invoice was not found' });
      if (actor.role === UserRole.PATIENT) {
        const patient = await this.prisma.patient.findFirst({ where: { userId: actor.userId }, select: { id: true } });
        if (!patient || invoice.patientId !== patient.id) throw new ForbiddenException({ code: 'INVOICE_ACCESS_DENIED', message: 'Patients may only access their own invoices' });
      } else if (actor.role === UserRole.DOCTOR) {
        throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Doctors may not access invoice records' });
      } else {
        this.assertStaff(actor);
      }
      return invoice;
    });
  }

  async finalize(actor: AuthenticatedActor, id: string, ip: string, requestId: string) {
    if (actor.role !== UserRole.RECEPTIONIST && actor.role !== UserRole.ACCOUNTANT) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only Receptionists and Accountants may finalize invoices' });
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, ip, requestId, () =>
      this.prisma.withWriteContext({ userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp: ip, requestId }, async (tx) => {
        const initial = await tx.invoice.findFirst({ where: { id } });
        if (!initial) throw new NotFoundException({ code: 'INVOICE_NOT_FOUND', message: 'Invoice was not found' });
        await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${id}::uuid AND "hospitalId" = ${actor.hospitalId}::uuid FOR UPDATE`;
        const invoice = await tx.invoice.findFirst({ where: { id, hospitalId: actor.hospitalId } });
        if (!invoice) throw new NotFoundException({ code: 'INVOICE_NOT_FOUND', message: 'Invoice was not found' });
        if (invoice.status !== InvoiceStatus.DRAFT) throw new ConflictException({ code: 'INVALID_INVOICE_TRANSITION', message: 'Only draft invoices may be finalized' });
        const updated = await tx.invoice.update({ where: { id }, data: { status: InvoiceStatus.FINALIZED, finalizedAt: new Date(), finalizedByUserId: actor.userId } });
        await tx.auditLog.create({ data: { hospitalId: actor.hospitalId, actorUserId: actor.userId, action: 'UPDATE', targetType: 'Invoice', targetId: id, ipAddress: ip, requestId, occurredAt: new Date() } });
        const patient = await tx.patient.findFirst({ where: { hospitalId: actor.hospitalId, id: invoice.patientId }, select: { userId: true } });
        if (patient) await this.notifications.createEvent(tx, {
          hospitalId: actor.hospitalId,
          recipientUserId: patient.userId,
          eventType: NotificationEventType.INVOICE_GENERATED,
          idempotencyKey: `invoice:${invoice.id}:generated`,
          invoiceId: invoice.id,
          channels: [NotificationChannel.EMAIL, NotificationChannel.IN_APP],
        });
        return updated;
      }),
    );
  }

  async history(actor: AuthenticatedActor, id: string, ip: string, requestId: string) {
    this.assertStaff(actor);
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, ip, requestId, () =>
      this.prisma.auditLog.findMany({ where: { targetType: 'Invoice', targetId: id }, orderBy: { occurredAt: 'asc' } }),
    );
  }

  async report(actor: AuthenticatedActor, query: InvoiceListQueryDto, ip: string, requestId: string) {
    if (actor.role !== UserRole.HOSPITAL_ADMIN && actor.role !== UserRole.ACCOUNTANT) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only Hospital Admin and Accountant may view billing reports' });
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, ip, requestId, async () => {
      const where: Prisma.InvoiceWhereInput = {};
      if (query.search?.trim()) where.invoiceNumber = { contains: query.search.trim(), mode: 'insensitive' };
      const hospital = await this.prisma.hospital.findUnique({ where: { id: actor.hospitalId }, select: { timezone: true } });
      if (!hospital) throw new NotFoundException({ code: 'HOSPITAL_NOT_FOUND', message: 'Hospital was not found' });
      const start = query.from ? (/^\d{4}-\d{2}-\d{2}$/.test(query.from) ? hospitalLocalDateBoundary(query.from, hospital.timezone) : new Date(query.from)) : undefined;
      const endExclusive = query.to ? (/^\d{4}-\d{2}-\d{2}$/.test(query.to) ? hospitalLocalDateBoundary(query.to, hospital.timezone) : undefined) : undefined;
      const end = query.to && !endExclusive ? new Date(query.to) : undefined;
      if ((start && !Number.isFinite(start.getTime())) || (end && !Number.isFinite(end.getTime())) || (start && end && start > end) || (start && endExclusive && start >= endExclusive)) throw new BadRequestException({ code: 'INVALID_REPORT_DATE_RANGE', message: 'Report dates must form a valid increasing range' });
      where.createdAt = { ...(start ? { gte: start } : {}), ...(endExclusive ? { lt: endExclusive } : {}), ...(end ? { lte: end } : {}) };
      const invoiceGroups = await this.prisma.invoice.groupBy({
        by: ['currencyCode', 'status'],
        where,
        _count: { _all: true },
        _sum: { totalAmount: true },
      });
      const byCurrency: Record<string, { count: number; byStatus: Record<string, { count: number; invoiceValue: string }> }> = {};
      let count = 0;
      for (const group of invoiceGroups) {
        const currency = byCurrency[group.currencyCode] ??= { count: 0, byStatus: {} };
        const groupCount = group._count._all;
        const status = currency.byStatus[group.status] = { count: groupCount, invoiceValue: (group._sum.totalAmount ?? new Prisma.Decimal(0)).toFixed(2) };
        currency.count += status.count;
        count += groupCount;
      }
      return { count, byCurrency };
    });
  }
}
