import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AppointmentStatus, AvailabilityExceptionKind, NotificationChannel, NotificationEventType, Prisma, UserRole } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuthenticatedActor } from '../../common/auth-types';
import { TenantAccessService } from '../../common/tenant-access.service';
import { TenantContextService } from '../../common/tenant-context.service';
import { PrismaService } from '../prisma/prisma.service';
import { MedicalRecordsService } from '../medical-records/medical-records.service';
import { NotificationsService } from '../notifications/notifications.service';
import { hospitalLocalDateBoundary } from '../analytics/analytics.period';
import { AppointmentListQueryDto, AvailabilityExceptionDto, AvailabilityQueryDto, BookAppointmentDto, CreateAvailabilityDto, FollowUpListQueryDto, RescheduleAppointmentDto, SetFollowUpDto, UpdateAvailabilityDto } from './appointments.dto';
import { AvailabilityException, buildSlotsForDate, dateKey, localTimeDate, offsetAt, overlaps, parseDate, partsAt, reminderDeadlines, Schedule, Slot } from './appointments.scheduling';
const OCCUPYING_STATUSES: AppointmentStatus[] = [AppointmentStatus.PENDING, AppointmentStatus.CONFIRMED, AppointmentStatus.IN_PROGRESS, AppointmentStatus.COMPLETED];

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' ? value as Record<string, unknown> : undefined;
}

function isUnique(error: unknown): boolean {
  const code = asRecord(error)?.code;
  return typeof code === 'string' && ['P2002', 'P2004', 'P2034'].includes(code);
}

function isPostgresExclusionConflict(error: unknown): boolean {
  const record = asRecord(error);
  const meta = asRecord(record?.meta);
  const adapterError = asRecord(meta?.driverAdapterError);
  const cause = asRecord(adapterError?.cause);
  return record?.code === 'P2039' && cause?.code === '23P01';
}

@Injectable()
export class AppointmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantAccess: TenantAccessService,
    private readonly tenantContext: TenantContextService,
    private readonly medicalRecords: MedicalRecordsService,
    private readonly notifications: NotificationsService,
  ) {}

  private targetHospital(actor: AuthenticatedActor, requested?: string): string {
    if (actor.role === UserRole.SUPER_ADMIN) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Super Admin has no appointment permission in the PRD' });
    if (requested && requested !== actor.hospitalId) this.tenantAccess.assertSameHospital(actor, requested);
    return requested ?? actor.hospitalId;
  }

  private inHospital<T>(actor: AuthenticatedActor, hospitalId: string, ip: string, requestId: string, callback: () => Promise<T>): Promise<T> {
    return this.tenantContext.runAsHospital(actor, hospitalId, ip, requestId, callback);
  }

  private async timezone(hospitalId: string): Promise<string> {
    const hospital = await this.prisma.hospital.findUnique({ where: { id: hospitalId }, select: { id: true, timezone: true, isActive: true, isPlatformTenant: true } });
    if (!hospital || !hospital.isActive || hospital.isPlatformTenant) throw new NotFoundException({ code: 'HOSPITAL_NOT_FOUND', message: 'Customer hospital was not found' });
    return hospital.timezone;
  }

  private async slotsForDate(doctorId: string, departmentId: string, date: string, timezone: string, schedules?: Schedule[], exceptions?: AvailabilityException[]): Promise<Slot[]> {
    const day = parseDate(date);
    const rows = schedules ?? await this.prisma.doctorAvailability.findMany({
      where: { doctorId, departmentId, isActive: true, effectiveFrom: { lte: day }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: day } }] },
    });
    const exceptionRows = exceptions ?? await this.prisma.doctorAvailabilityException.findMany({ where: { exceptionDate: day, availabilityId: { in: rows.map((row) => row.id) } } });
    return buildSlotsForDate(date, timezone, rows, exceptionRows);
  }

  async discoverAvailability(actor: AuthenticatedActor, query: AvailabilityQueryDto, ip: string, requestId: string): Promise<unknown[]> {
    if (actor.role !== UserRole.PATIENT && actor.role !== UserRole.RECEPTIONIST) {
      throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only Patients and Receptionists may discover bookable appointment slots' });
    }
    const hospitalId = this.targetHospital(actor, query.hospitalId); const from = parseDate(query.from); const to = parseDate(query.to);
    if (from > to) throw new BadRequestException({ code: 'INVALID_DATE_RANGE', message: 'from must be on or before to' });
    return this.inHospital(actor, hospitalId, ip, requestId, async () => {
      const timezone = await this.timezone(hospitalId);
      const [doctor, membership] = await Promise.all([
        this.prisma.doctor.findFirst({ where: { id: query.doctorId, isActive: true, deletedAt: null }, select: { id: true, userId: true } }),
        this.prisma.doctorDepartment.findFirst({ where: { doctorId: query.doctorId, departmentId: query.departmentId }, select: { doctorId: true } }),
      ]);
      if (!doctor || !membership) throw new NotFoundException({ code: 'DOCTOR_DEPARTMENT_NOT_FOUND', message: 'Active doctor department membership was not found' });
      const [schedules, department] = await Promise.all([
        this.prisma.doctorAvailability.findMany({ where: { doctorId: doctor.id, departmentId: query.departmentId, isActive: true, effectiveFrom: { lte: to }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: from } }] } }),
        this.prisma.department.findFirst({ where: { id: query.departmentId, isActive: true }, select: { id: true } }),
      ]);
      if (!department) throw new NotFoundException({ code: 'DEPARTMENT_NOT_FOUND', message: 'Active department was not found' });
      const exceptions = await this.prisma.doctorAvailabilityException.findMany({ where: { availabilityId: { in: schedules.map((s) => s.id) }, exceptionDate: { gte: from, lte: to } } });
      const lower = new Date(from.getTime() - 36 * 3600000); const upper = new Date(to.getTime() + 60 * 3600000);
      const busy = await this.prisma.appointment.findMany({ where: { doctorId: doctor.id, deletedAt: null, status: { in: OCCUPYING_STATUSES }, startAt: { lt: upper }, endAt: { gt: lower } }, select: { startAt: true, endAt: true } });
      const found: Slot[] = [];
      for (let day = from; day <= to; day = new Date(day.getTime() + 86400000)) {
        const dkey = dateKey(day);
        found.push(...await this.slotsForDate(doctor.id, query.departmentId, dkey, timezone, schedules, exceptions));
      }
      return found.filter((slot) => !busy.some((a) => overlaps(slot.startAt, slot.endAt, a.startAt, a.endAt))).map((slot) => ({ startAt: slot.startAt.toISOString(), endAt: slot.endAt.toISOString(), timezone: slot.timezone, startOffsetMinutes: slot.startOffsetMinutes, endOffsetMinutes: slot.endOffsetMinutes }));
    });
  }

  async book(actor: AuthenticatedActor, dto: BookAppointmentDto, ip: string, requestId: string): Promise<unknown> {
    const hospitalId = actor.hospitalId;
    if (actor.role !== UserRole.PATIENT && actor.role !== UserRole.RECEPTIONIST) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only a Patient or Receptionist may create an appointment' });
    const patient = actor.role === UserRole.PATIENT
      ? await this.prisma.patient.findFirst({ where: { userId: actor.userId, deletedAt: null }, select: { id: true, hospitalId: true, userId: true } })
      : dto.patientId ? await this.prisma.patient.findFirst({ where: { id: dto.patientId, deletedAt: null }, select: { id: true, hospitalId: true, userId: true } }) : null;
    if (!patient || patient.hospitalId !== hospitalId || (actor.role === UserRole.PATIENT && dto.patientId && dto.patientId !== patient.id)) throw new ForbiddenException({ code: 'PATIENT_SCOPE_DENIED', message: 'Patient may only book for their own account; Receptionist must specify a same-hospital patient' });
    const startAt = new Date(dto.startAt); const endAt = new Date(dto.endAt);
    const hasOffset = (value: string) => /T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(value);
    if (!hasOffset(dto.startAt) || !hasOffset(dto.endAt) || !Number.isFinite(startAt.getTime()) || !Number.isFinite(endAt.getTime()) || startAt >= endAt) throw new BadRequestException({ code: 'INVALID_APPOINTMENT_INTERVAL', message: 'startAt and endAt must be timezone-qualified instants with startAt before endAt' });
    try {
      return await this.inHospital(actor, hospitalId, ip, requestId, async () => {
        const timezone = await this.timezone(hospitalId);
        return await this.prisma.withWriteContext({ userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId, role: actor.role, clientIp: ip, requestId }, async (tx) => {
          await tx.$queryRaw`WITH locked AS MATERIALIZED (SELECT "medcore_lock_appointment_scope"(${hospitalId}::uuid, ARRAY[${dto.doctorId}::uuid], ${patient.id}::uuid, NULL)) SELECT true AS locked FROM locked`;
          const doctor = await tx.doctor.findFirst({ where: { id: dto.doctorId, isActive: true, deletedAt: null }, select: { id: true, userId: true } });
          const membership = await tx.doctorDepartment.findFirst({ where: { doctorId: dto.doctorId, departmentId: dto.departmentId }, select: { doctorId: true } });
          if (!doctor || !membership) throw new NotFoundException({ code: 'DOCTOR_DEPARTMENT_NOT_FOUND', message: 'Active doctor department membership was not found' });
          const hospitalDay = partsAt(startAt, timezone); const dayKey = `${hospitalDay.year}-${String(hospitalDay.month).padStart(2, '0')}-${String(hospitalDay.day).padStart(2, '0')}`;
          if (!dto.isEmergency) {
            const slots = await this.slotsForDate(dto.doctorId, dto.departmentId, dayKey, timezone);
            if (!slots.some((slot) => slot.startAt.getTime() === startAt.getTime() && slot.endAt.getTime() === endAt.getTime())) throw new ConflictException({ code: 'SLOT_UNAVAILABLE', message: 'This slot is not in the doctor availability calendar.' });
          }
          const conflicts = await tx.appointment.findFirst({ where: { deletedAt: null, status: { in: OCCUPYING_STATUSES }, startAt: { lt: endAt }, endAt: { gt: startAt }, OR: [{ doctorId: dto.doctorId }, { patientId: patient.id }], }, select: { id: true } });
          if (conflicts) throw new ConflictException({ code: 'SLOT_UNAVAILABLE', message: 'This slot was just booked by another patient.' });
          const appointment = await tx.appointment.create({ data: {
            id: randomUUID(), hospitalId, doctorId: dto.doctorId, departmentId: dto.departmentId, patientId: patient.id,
            startAt, endAt, scheduledTimezone: timezone, startOffsetMinutes: offsetAt(startAt, timezone), endOffsetMinutes: offsetAt(endAt, timezone),
            isEmergency: dto.isEmergency ?? false, status: AppointmentStatus.PENDING, createdByUserId: actor.userId,
          }, include: this.appointmentView() });
          if (dto.isEmergency) {
            await this.notifications.createEvent(tx, {
              hospitalId,
              recipientUserId: doctor.userId,
              eventType: NotificationEventType.EMERGENCY_APPOINTMENT,
              idempotencyKey: `emergency:${appointment.id}:doctor`,
              appointmentId: appointment.id,
              channels: [NotificationChannel.IN_APP, NotificationChannel.SMS],
            });
          }
          return appointment;
        });
      });
    } catch (error) {
      if (isUnique(error) || isPostgresExclusionConflict(error)) throw new ConflictException({ code: 'SLOT_UNAVAILABLE', message: 'This slot was just booked by another patient.' });
      throw error;
    }
  }

  private appointmentView(): Prisma.AppointmentInclude {
    return { doctor: { include: { user: { select: { firstName: true, lastName: true } } } }, patient: { include: { user: { select: { firstName: true, lastName: true } } } }, department: { select: { id: true, name: true } } };
  }

  private async assertReadScope(actor: AuthenticatedActor, hospitalId: string, doctorId: string, patientUserId: string): Promise<void> {
    if (actor.role === UserRole.RECEPTIONIST) return;
    if (actor.role === UserRole.PATIENT && actor.userId === patientUserId) return;
    if (actor.role === UserRole.DOCTOR) {
      const doctor = await this.prisma.doctor.findFirst({ where: { userId: actor.userId, id: doctorId, isActive: true }, select: { id: true } });
      if (doctor) return;
    }
    throw new ForbiddenException({ code: 'APPOINTMENT_ACCESS_DENIED', message: 'You are not authorized to access this appointment' });
  }

  async listToday(actor: AuthenticatedActor, ip: string, requestId: string): Promise<unknown> {
    if (actor.role !== UserRole.DOCTOR && actor.role !== UserRole.RECEPTIONIST) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only a Doctor or Receptionist may view today’s appointments' });
    const hospital = await this.prisma.hospital.findUnique({ where: { id: actor.hospitalId }, select: { timezone: true } });
    if (!hospital) throw new NotFoundException({ code: 'HOSPITAL_NOT_FOUND', message: 'Hospital was not found' });
    const parts = partsAt(new Date(), hospital.timezone);
    const localDate = [String(parts.year).padStart(4, '0'), String(parts.month).padStart(2, '0'), String(parts.day).padStart(2, '0')].join('-');
    const next = new Date(localDate + 'T00:00:00.000Z');
    next.setUTCDate(next.getUTCDate() + 1);
    const nextDate = [String(next.getUTCFullYear()).padStart(4, '0'), String(next.getUTCMonth() + 1).padStart(2, '0'), String(next.getUTCDate()).padStart(2, '0')].join('-');
    const start = hospitalLocalDateBoundary(localDate, hospital.timezone);
    const end = hospitalLocalDateBoundary(nextDate, hospital.timezone);
    const today = await this.list(actor, Object.assign(new AppointmentListQueryDto(), { from: start.toISOString(), to: new Date(end.getTime() - 1).toISOString(), page: 1, pageSize: 100 }), ip, requestId);
    const items = [...today.items].sort((left: any, right: any) => new Date(left.startAt).getTime() - new Date(right.startAt).getTime());
    const doctorFilter = actor.role === UserRole.DOCTOR
      ? await this.inHospital(actor, actor.hospitalId, ip, requestId, () => this.prisma.doctor.findFirst({ where: { userId: actor.userId, hospitalId: actor.hospitalId, isActive: true }, select: { id: true } }))
      : null;
    const statusRows = await this.inHospital(actor, actor.hospitalId, ip, requestId, () => this.prisma.appointment.groupBy({
      by: ['status'],
      where: { hospitalId: actor.hospitalId, deletedAt: null, startAt: { gte: start, lt: end }, ...(doctorFilter ? { doctorId: doctorFilter.id } : {}) },
      _count: { _all: true },
    }));
    return { ...today, items, timezone: hospital.timezone, appointmentsByStatus: statusRows.map((row) => ({ status: row.status, count: row._count._all })) };
  }

  async patientDashboardSummary(actor: AuthenticatedActor, ip: string, requestId: string) {
    if (actor.role !== UserRole.PATIENT) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Patient dashboard metrics require Patient' });
    const hospitalId = this.targetHospital(actor);
    return this.inHospital(actor, hospitalId, ip, requestId, async () => {
      const patient = await this.prisma.patient.findFirst({ where: { userId: actor.userId, hospitalId, deletedAt: null }, select: { id: true } });
      if (!patient) throw new ForbiddenException({ code: 'PATIENT_SCOPE_DENIED', message: 'Patient profile is not available' });
      const rows = await this.prisma.appointment.groupBy({ by: ['status'], where: { hospitalId, patientId: patient.id, deletedAt: null }, _count: { _all: true } });
      return Object.fromEntries(rows.map((row) => [row.status, row._count._all]));
    });
  }
  async list(actor: AuthenticatedActor, query: AppointmentListQueryDto, ip: string, requestId: string): Promise<{ items: unknown[]; page: number; pageSize: number; total: number }> {
    const hospitalId = this.targetHospital(actor, query.hospitalId);
    return this.inHospital(actor, hospitalId, ip, requestId, async () => {
      const where: Prisma.AppointmentWhereInput = { deletedAt: null };
      if (actor.role === UserRole.PATIENT) {
        const patient = await this.prisma.patient.findFirst({ where: { userId: actor.userId, deletedAt: null }, select: { id: true } });
        if (!patient) throw new ForbiddenException({ code: 'PATIENT_SCOPE_DENIED', message: 'Patient profile is not available' });
        where.patientId = patient.id;
        if (query.patientId && query.patientId !== patient.id) throw new ForbiddenException({ code: 'PATIENT_SCOPE_DENIED', message: 'Patient may only view their own appointments' });
      } else if (actor.role === UserRole.DOCTOR) {
        const doctor = await this.prisma.doctor.findFirst({ where: { userId: actor.userId, isActive: true }, select: { id: true } });
        if (!doctor) throw new ForbiddenException({ code: 'DOCTOR_PROFILE_REQUIRED', message: 'Active Doctor profile is required' });
        where.doctorId = doctor.id;
        if (query.doctorId && query.doctorId !== doctor.id) throw new ForbiddenException({ code: 'APPOINTMENT_ACCESS_DENIED', message: 'Doctor may only view assigned appointments' });
        if (query.patientId) where.patientId = query.patientId;
      } else if (actor.role === UserRole.RECEPTIONIST) {
        if (query.patientId) where.patientId = query.patientId;
        if (query.doctorId) where.doctorId = query.doctorId;
      } else throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'This role cannot access appointment records' });
      if (actor.role === UserRole.PATIENT && query.doctorId) where.doctorId = query.doctorId;
      if (query.departmentId) where.departmentId = query.departmentId;
      if (query.status) where.status = query.status;
      if (query.from || query.to) where.startAt = { ...(query.from ? { gte: new Date(query.from) } : {}), ...(query.to ? { lte: new Date(query.to) } : {}) };
      const page = query.page ?? 1; const pageSize = query.pageSize ?? 20;
      const [total, items] = await Promise.all([
        this.prisma.appointment.count({ where }),
        this.prisma.appointment.findMany({ where, orderBy: { startAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize, include: this.appointmentView() }),
      ]);
      return { items, page, pageSize, total };
    });
  }

  async get(actor: AuthenticatedActor, id: string, hospitalId?: string, ip = '', requestId = ''): Promise<unknown> {
    const target = this.targetHospital(actor, hospitalId);
    return this.inHospital(actor, target, ip, requestId, async () => {
      const record = await this.prisma.appointment.findFirst({ where: { id, deletedAt: null }, include: this.appointmentView() });
      if (!record) throw new NotFoundException({ code: 'APPOINTMENT_NOT_FOUND', message: 'Appointment was not found' });
      await this.assertReadScope(actor, target, record.doctorId, record.patient.userId);
      return record;
    });
  }

  async history(actor: AuthenticatedActor, id: string, hospitalId: string | undefined, ip: string, requestId: string): Promise<unknown> {
    const target = this.targetHospital(actor, hospitalId);
    return this.inHospital(actor, target, ip, requestId, async () => {
      const appointment = await this.prisma.appointment.findFirst({ where: { id, deletedAt: null }, select: { id: true, doctorId: true, patient: { select: { userId: true } } } });
      if (!appointment) throw new NotFoundException({ code: 'APPOINTMENT_NOT_FOUND', message: 'Appointment was not found' });
      await this.assertReadScope(actor, target, appointment.doctorId, appointment.patient.userId);
      const [audit, reschedules] = await Promise.all([
        this.prisma.auditLog.findMany({ where: { targetType: 'Appointment', targetId: id }, orderBy: { occurredAt: 'asc' }, select: { action: true, actorUserId: true, occurredAt: true, requestId: true } }),
        this.prisma.appointmentReschedule.findMany({ where: { appointmentId: id }, orderBy: { createdAt: 'asc' } }),
      ]);
      return { audit, reschedules };
    });
  }

  async reschedule(actor: AuthenticatedActor, id: string, hospitalId: string | undefined, dto: RescheduleAppointmentDto, ip: string, requestId: string): Promise<unknown> {
    const target = this.targetHospital(actor, hospitalId);
    if (actor.role !== UserRole.RECEPTIONIST) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only a Receptionist may reschedule an appointment' });
    const startAt = new Date(dto.startAt);
    const endAt = new Date(dto.endAt);
    const hasOffset = (value: string) => /T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(value);
    if (!hasOffset(dto.startAt) || !hasOffset(dto.endAt) || !Number.isFinite(startAt.getTime()) || !Number.isFinite(endAt.getTime()) || startAt >= endAt) {
      throw new BadRequestException({ code: 'INVALID_APPOINTMENT_INTERVAL', message: 'startAt and endAt must be timezone-qualified instants with startAt before endAt' });
    }

    try {
      return await this.inHospital(actor, target, ip, requestId, () => this.prisma.withWriteContext({
        userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: target, role: actor.role, clientIp: ip, requestId,
      }, async (tx) => {
        const before = await tx.appointment.findFirst({
          where: { id, deletedAt: null },
          select: { id: true, doctorId: true, patientId: true },
        });
        if (!before) throw new NotFoundException({ code: 'APPOINTMENT_NOT_FOUND', message: 'Appointment was not found' });

        await tx.$queryRaw`WITH locked AS MATERIALIZED (SELECT "medcore_lock_appointment_scope"(${target}::uuid, ARRAY[${before.doctorId}::uuid, ${dto.doctorId}::uuid], ${before.patientId}::uuid, ${id}::uuid)) SELECT true AS locked`;
        const current = await tx.appointment.findFirstOrThrow({
          where: { id, deletedAt: null },
          include: { medicalRecord: { select: { id: true } } },
        });
        if (current.status !== AppointmentStatus.PENDING && current.status !== AppointmentStatus.CONFIRMED) {
          throw new ConflictException({ code: 'APPOINTMENT_NOT_RESCHEDULABLE', message: 'Only pending or confirmed appointments may be rescheduled' });
        }
        if (current.medicalRecord) {
          throw new ConflictException({ code: 'APPOINTMENT_ENCOUNTER_STARTED', message: 'An appointment cannot be rescheduled after its encounter has started' });
        }

        const timezone = await this.timezone(target);
        const [doctor, membership, department] = await Promise.all([
          tx.doctor.findFirst({ where: { id: dto.doctorId, isActive: true, deletedAt: null }, select: { id: true } }),
          tx.doctorDepartment.findFirst({ where: { doctorId: dto.doctorId, departmentId: dto.departmentId }, select: { doctorId: true } }),
          tx.department.findFirst({ where: { id: dto.departmentId, isActive: true }, select: { id: true } }),
        ]);
        if (!doctor || !membership) throw new NotFoundException({ code: 'DOCTOR_DEPARTMENT_NOT_FOUND', message: 'Active doctor department membership was not found' });
        if (!department) throw new NotFoundException({ code: 'DEPARTMENT_NOT_FOUND', message: 'Active department was not found' });

        if (!current.isEmergency) {
          const local = partsAt(startAt, timezone);
          const localDate = `${local.year}-${String(local.month).padStart(2, '0')}-${String(local.day).padStart(2, '0')}`;
          const slots = await this.slotsForDate(dto.doctorId, dto.departmentId, localDate, timezone);
          if (!slots.some((slot) => slot.startAt.getTime() === startAt.getTime() && slot.endAt.getTime() === endAt.getTime())) {
            throw new ConflictException({ code: 'SLOT_UNAVAILABLE', message: 'This slot is not in the doctor availability calendar.' });
          }
        }

        const conflicts = await tx.appointment.findFirst({
          where: {
            id: { not: id },
            deletedAt: null,
            status: { in: OCCUPYING_STATUSES },
            startAt: { lt: endAt },
            endAt: { gt: startAt },
            OR: [{ doctorId: dto.doctorId }, { patientId: current.patientId }],
          },
          select: { id: true },
        });
        if (conflicts) throw new ConflictException({ code: 'SLOT_UNAVAILABLE', message: 'This slot conflicts with another appointment.' });

        const startOffsetMinutes = offsetAt(startAt, timezone);
        const endOffsetMinutes = offsetAt(endAt, timezone);
        await tx.appointmentReschedule.create({ data: {
          hospitalId: target,
          appointmentId: id,
          changedByUserId: actor.userId,
          oldDoctorId: current.doctorId,
          oldDepartmentId: current.departmentId,
          oldStartAt: current.startAt,
          oldEndAt: current.endAt,
          oldScheduledTimezone: current.scheduledTimezone,
          oldStartOffsetMinutes: current.startOffsetMinutes,
          oldEndOffsetMinutes: current.endOffsetMinutes,
          newDoctorId: dto.doctorId,
          newDepartmentId: dto.departmentId,
          newStartAt: startAt,
          newEndAt: endAt,
          newScheduledTimezone: timezone,
          newStartOffsetMinutes: startOffsetMinutes,
          newEndOffsetMinutes: endOffsetMinutes,
          reason: dto.reason?.trim() || null,
        } });
        return tx.appointment.update({
          where: { id },
          data: {
            doctorId: dto.doctorId,
            departmentId: dto.departmentId,
            startAt,
            endAt,
            scheduledTimezone: timezone,
            startOffsetMinutes,
            endOffsetMinutes,
          },
          include: this.appointmentView(),
        });
      }));
    } catch (error) {
      if (isUnique(error) || isPostgresExclusionConflict(error)) throw new ConflictException({ code: 'SLOT_UNAVAILABLE', message: 'This slot was just booked by another patient.' });
      throw error;
    }
  }

  async changeStatus(actor: AuthenticatedActor, id: string, hospitalId: string | undefined, status: AppointmentStatus, reason: string | undefined, ip: string, requestId: string): Promise<unknown> {
    const target = this.targetHospital(actor, hospitalId);
    if (actor.role !== UserRole.DOCTOR && actor.role !== UserRole.RECEPTIONIST) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only the assigned Doctor or Receptionist may change appointment status' });
    return this.inHospital(actor, target, ip, requestId, async () => this.prisma.withWriteContext({ userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: target, role: actor.role, clientIp: ip, requestId }, async (tx) => {
      const before = await tx.appointment.findFirst({ where: { id, deletedAt: null }, select: { id: true, doctorId: true, patientId: true, status: true } });
      if (!before) throw new NotFoundException({ code: 'APPOINTMENT_NOT_FOUND', message: 'Appointment was not found' });
      await tx.$queryRaw`WITH locked AS MATERIALIZED (SELECT "medcore_lock_appointment_scope"(${target}::uuid, ARRAY[${before.doctorId}::uuid], ${before.patientId}::uuid, ${id}::uuid)) SELECT true AS locked FROM locked`;
      const current = await tx.appointment.findFirstOrThrow({ where: { id, deletedAt: null }, select: { id: true, doctorId: true, patientId: true, startAt: true, status: true } });
      const doctor = actor.role === UserRole.DOCTOR ? await tx.doctor.findFirst({ where: { id: current.doctorId, userId: actor.userId, isActive: true }, select: { id: true } }) : null;
      if (actor.role === UserRole.DOCTOR && !doctor) throw new ForbiddenException({ code: 'ASSIGNED_DOCTOR_REQUIRED', message: 'Only the assigned Doctor may change this appointment status' });
      const allowed = actor.role === UserRole.RECEPTIONIST
        ? (current.status === AppointmentStatus.PENDING && (status === AppointmentStatus.CONFIRMED || status === AppointmentStatus.CANCELLED)) || (current.status === AppointmentStatus.CONFIRMED && (status === AppointmentStatus.CANCELLED || status === AppointmentStatus.NO_SHOW))
        : (current.status === AppointmentStatus.CONFIRMED && status === AppointmentStatus.IN_PROGRESS) || (current.status === AppointmentStatus.IN_PROGRESS && status === AppointmentStatus.COMPLETED);
      if (!allowed) throw new ConflictException({ code: 'INVALID_STATUS_TRANSITION', message: 'This appointment status transition is not allowed' });
      const updated = await tx.appointment.update({ where: { id }, data: { status, statusChangedAt: new Date(), cancelledAt: status === AppointmentStatus.CANCELLED ? new Date() : undefined, cancellationReason: status === AppointmentStatus.CANCELLED ? reason?.trim() : undefined }, include: this.appointmentView() });
      if (status === AppointmentStatus.CONFIRMED) {
        const patient = await tx.patient.findFirst({ where: { hospitalId: target, id: current.patientId }, select: { userId: true } });
        if (patient) await this.notifications.createEvent(tx, {
          hospitalId: target,
          recipientUserId: patient.userId,
          eventType: NotificationEventType.APPOINTMENT_CONFIRMED,
          idempotencyKey: `appointment:${current.id}:confirmed`,
          appointmentId: current.id,
          channels: [NotificationChannel.EMAIL, NotificationChannel.SMS, NotificationChannel.IN_APP],
        });
      }
      if (status === AppointmentStatus.CANCELLED) {
        const patient = await tx.patient.findFirst({ where: { hospitalId: target, id: current.patientId }, select: { userId: true } });
        if (patient) await this.notifications.createEvent(tx, {
          hospitalId: target,
          recipientUserId: patient.userId,
          eventType: NotificationEventType.APPOINTMENT_CANCELLED,
          idempotencyKey: `appointment:${current.id}:cancelled`,
          appointmentId: current.id,
          channels: [NotificationChannel.EMAIL, NotificationChannel.SMS, NotificationChannel.IN_APP],
        });
      }
      if (status === AppointmentStatus.IN_PROGRESS) {
        const medicalRecord = await this.medicalRecords.createForStartedAppointment(tx, {
          hospitalId: target,
          appointmentId: current.id,
          doctorId: doctor!.id,
        });
        return { ...updated, medicalRecord };
      }
      if (status === AppointmentStatus.CONFIRMED) await this.scheduleReminders(tx, { hospitalId: target, appointmentId: current.id, patientId: current.patientId, startAt: current.startAt });
      return updated;
    }));
  }

  private async scheduleReminders(
    tx: Prisma.TransactionClient,
    appointment: { hospitalId: string; appointmentId: string; patientId: string; startAt: Date },
  ): Promise<void> {
    const patient = await tx.patient.findFirst({
      where: { hospitalId: appointment.hospitalId, id: appointment.patientId },
      select: { userId: true, user: { select: { email: true, phone: true, phoneVerifiedAt: true } } },
    });
    if (!patient) throw new NotFoundException({ code: 'PATIENT_NOT_FOUND', message: 'Appointment patient was not found' });

    const preferences = await tx.notificationPreference.findMany({
      where: { hospitalId: appointment.hospitalId, userId: patient.userId, channel: { in: [NotificationChannel.EMAIL, NotificationChannel.SMS] } },
      select: { channel: true, enabled: true },
    });
    const disabledChannels = new Set(preferences.filter((preference) => !preference.enabled).map((preference) => preference.channel));
    const channels = [
      ...(disabledChannels.has(NotificationChannel.EMAIL) ? [] : [NotificationChannel.EMAIL]),
      ...(patient.user.phone && patient.user.phoneVerifiedAt && !disabledChannels.has(NotificationChannel.SMS) ? [NotificationChannel.SMS] : []),
    ];
    if (!channels.length) return;

    const now = new Date();
    for (const reminder of reminderDeadlines(appointment.startAt, now)) {
      const notification = await tx.notification.create({ data: {
        hospitalId: appointment.hospitalId,
        recipientUserId: patient.userId,
        eventType: reminder.eventType,
        appointmentId: appointment.appointmentId,
      } });
      const expiresAt = new Date(reminder.dueAt.getTime() + 90 * 24 * 60 * 60 * 1000);
      for (const channel of channels) {
        const delivery = await tx.notificationDelivery.create({ data: {
          hospitalId: appointment.hospitalId,
          notificationId: notification.id,
          channel,
          expiresAt,
        } });
        await tx.appointmentReminderOutbox.create({ data: {
          hospitalId: appointment.hospitalId,
          notificationDeliveryId: delivery.id,
          dueAt: reminder.dueAt,
        } });
      }
    }
  }

  async createAvailability(actor: AuthenticatedActor, dto: CreateAvailabilityDto, ip: string, requestId: string): Promise<unknown> {
    if (actor.role !== UserRole.DOCTOR) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only a Doctor may manage their own availability' });
    const hospitalId = actor.hospitalId; const from = parseDate(dto.effectiveFrom); const to = dto.effectiveTo ? parseDate(dto.effectiveTo) : null;
    if (to && from > to) throw new BadRequestException({ code: 'INVALID_EFFECTIVE_RANGE', message: 'effectiveFrom must be on or before effectiveTo' });
    const startLocalTime = localTimeDate(dto.startLocalTime); const endLocalTime = localTimeDate(dto.endLocalTime);
    if (startLocalTime >= endLocalTime) throw new BadRequestException({ code: 'INVALID_SCHEDULE_INTERVAL', message: 'Schedule start must be before its end' });
    return this.inHospital(actor, hospitalId, ip, requestId, () => this.prisma.withWriteContext({ userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId, role: actor.role, clientIp: ip, requestId }, async (tx) => {
      const doctor = await tx.doctor.findFirst({ where: { userId: actor.userId, isActive: true, deletedAt: null }, select: { id: true } });
      if (!doctor) throw new ForbiddenException({ code: 'DOCTOR_PROFILE_REQUIRED', message: 'Active Doctor profile is required' });
      const membership = await tx.doctorDepartment.findFirst({ where: { doctorId: doctor.id, departmentId: dto.departmentId }, select: { doctorId: true } });
      if (!membership) throw new NotFoundException({ code: 'DOCTOR_DEPARTMENT_NOT_FOUND', message: 'Doctor is not assigned to this department' });
      try { return await tx.doctorAvailability.create({ data: { hospitalId, doctorId: doctor.id, departmentId: dto.departmentId, weekday: dto.weekday, startLocalTime, endLocalTime, slotMinutes: dto.slotMinutes, effectiveFrom: from, effectiveTo: to } }); }
      catch (error) { if (isUnique(error)) throw new ConflictException({ code: 'SCHEDULE_OVERLAP', message: 'This schedule overlaps another active recurring schedule for the Doctor.' }); throw error; }
    }));
  }

  async updateAvailability(actor: AuthenticatedActor, id: string, dto: UpdateAvailabilityDto, ip: string, requestId: string): Promise<unknown> {
    if (actor.role !== UserRole.DOCTOR) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only a Doctor may manage their own availability' });
    return this.inHospital(actor, actor.hospitalId, ip, requestId, () => this.prisma.withWriteContext({ userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp: ip, requestId }, async (tx) => {
      const doctor = await tx.doctor.findFirst({ where: { userId: actor.userId, isActive: true, deletedAt: null }, select: { id: true } });
      const current = await tx.doctorAvailability.findFirst({ where: { id, doctorId: doctor?.id } });
      if (!current) throw new NotFoundException({ code: 'AVAILABILITY_NOT_FOUND', message: 'Doctor availability schedule was not found' });
      const start = dto.startLocalTime ? localTimeDate(dto.startLocalTime) : current.startLocalTime;
      const end = dto.endLocalTime ? localTimeDate(dto.endLocalTime) : current.endLocalTime;
      const from = dto.effectiveFrom ? parseDate(dto.effectiveFrom) : current.effectiveFrom;
      const to = dto.effectiveTo ? parseDate(dto.effectiveTo) : current.effectiveTo;
      if (start >= end || (to && from > to)) throw new BadRequestException({ code: 'INVALID_AVAILABILITY_RANGE', message: 'Schedule local times and effective dates must be ordered' });
      try { return await tx.doctorAvailability.update({ where: { id }, data: {
        departmentId: dto.departmentId, weekday: dto.weekday, startLocalTime: dto.startLocalTime ? start : undefined,
        endLocalTime: dto.endLocalTime ? end : undefined, slotMinutes: dto.slotMinutes, effectiveFrom: dto.effectiveFrom ? from : undefined,
        effectiveTo: dto.effectiveTo ? to : undefined, isActive: dto.isActive,
      } }); }
      catch (error) { if (isUnique(error)) throw new ConflictException({ code: 'SCHEDULE_OVERLAP', message: 'This schedule overlaps another active recurring schedule or would strand a date exception.' }); throw error; }
    }));
  }

  async deactivateAvailability(actor: AuthenticatedActor, id: string, ip: string, requestId: string): Promise<unknown> {
    return this.updateAvailability(actor, id, { isActive: false }, ip, requestId);
  }

  async listMyAvailability(actor: AuthenticatedActor): Promise<unknown[]> {
    if (actor.role !== UserRole.DOCTOR) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only Doctors may view their schedule management list' });
    const doctor = await this.prisma.doctor.findFirst({ where: { userId: actor.userId, isActive: true, deletedAt: null }, select: { id: true } });
    if (!doctor) throw new ForbiddenException({ code: 'DOCTOR_PROFILE_REQUIRED', message: 'Active Doctor profile is required' });
    return this.prisma.doctorAvailability.findMany({ where: { doctorId: doctor.id }, orderBy: [{ weekday: 'asc' }, { startLocalTime: 'asc' }], include: { exceptions: true } });
  }

  async addAvailabilityException(actor: AuthenticatedActor, availabilityId: string, dto: AvailabilityExceptionDto, ip: string, requestId: string): Promise<unknown> {
    if (actor.role !== UserRole.DOCTOR) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only a Doctor may manage their own availability exceptions' });
    const exceptionDate = parseDate(dto.exceptionDate); const start = dto.startLocalTime ? localTimeDate(dto.startLocalTime) : null; const end = dto.endLocalTime ? localTimeDate(dto.endLocalTime) : null;
    if (dto.kind === AvailabilityExceptionKind.OVERRIDE_OPEN && (!start || !end || start >= end)) throw new BadRequestException({ code: 'INVALID_AVAILABILITY_OVERRIDE', message: 'OVERRIDE_OPEN requires ordered start and end local times' });
    if (dto.kind === AvailabilityExceptionKind.CLOSED && (dto.startLocalTime || dto.endLocalTime)) throw new BadRequestException({ code: 'INVALID_AVAILABILITY_EXCEPTION', message: 'CLOSED exceptions cannot include local times' });
    return this.inHospital(actor, actor.hospitalId, ip, requestId, () => this.prisma.withWriteContext({ userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp: ip, requestId }, async (tx) => {
      const doctor = await tx.doctor.findFirst({ where: { userId: actor.userId, isActive: true, deletedAt: null }, select: { id: true } });
      const schedule = await tx.doctorAvailability.findFirst({ where: { id: availabilityId, doctorId: doctor?.id }, select: { id: true } });
      if (!schedule) throw new NotFoundException({ code: 'AVAILABILITY_NOT_FOUND', message: 'Doctor availability schedule was not found' });
      try { return await tx.doctorAvailabilityException.create({ data: { hospitalId: actor.hospitalId, availabilityId, exceptionDate, kind: dto.kind, startLocalTime: start, endLocalTime: end, reason: dto.reason?.trim() || null, createdByUserId: actor.userId } }); }
      catch (error) { if (isUnique(error)) throw new ConflictException({ code: 'AVAILABILITY_EXCEPTION_EXISTS', message: 'An exception already exists for this schedule and local date, or the override is invalid.' }); throw error; }
    }));
  }

  async setFollowUp(actor: AuthenticatedActor, appointmentId: string, dto: SetFollowUpDto, ip: string, requestId: string): Promise<unknown> {
    if (actor.role !== UserRole.DOCTOR) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only a Doctor may set a follow-up recommendation' });
    let followUpDate: Date;
    if (/^\d{4}-\d{2}-\d{2}$/.test(dto.followUpDate)) {
      const hospital = await this.prisma.hospital.findUnique({ where: { id: actor.hospitalId }, select: { timezone: true } });
      if (!hospital) throw new NotFoundException({ code: 'HOSPITAL_NOT_FOUND', message: 'Hospital was not found' });
      followUpDate = hospitalLocalDateBoundary(dto.followUpDate, hospital.timezone);
    } else followUpDate = new Date(dto.followUpDate);
    if (!Number.isFinite(followUpDate.getTime())) throw new BadRequestException({ code: 'INVALID_FOLLOW_UP_DATE', message: 'followUpDate must be a valid date or date-time string' });
    return this.inHospital(actor, actor.hospitalId, ip, requestId, () => this.prisma.withWriteContext({
      userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp: ip, requestId,
    }, async (tx) => {
      const doctor = await tx.doctor.findFirst({ where: { userId: actor.userId, isActive: true, deletedAt: null }, select: { id: true } });
      if (!doctor) throw new ForbiddenException({ code: 'DOCTOR_PROFILE_REQUIRED', message: 'Active Doctor profile is required' });
      const appointment = await tx.appointment.findFirst({ where: { id: appointmentId, hospitalId: actor.hospitalId, doctorId: doctor.id, deletedAt: null }, select: { id: true, status: true } });
      if (!appointment) throw new NotFoundException({ code: 'APPOINTMENT_NOT_FOUND', message: 'Appointment was not found or not assigned to this Doctor' });
      if (appointment.status !== AppointmentStatus.IN_PROGRESS && appointment.status !== AppointmentStatus.COMPLETED) throw new BadRequestException({ code: 'FOLLOW_UP_NOT_AVAILABLE', message: 'Follow-ups may be recorded for in-progress or completed encounters' });
      const updated = await tx.appointment.update({
        where: { id: appointmentId },
        data: { followUpDate, followUpNote: dto.followUpNote?.trim() || null, followUpCompletedAt: null },
        select: { id: true, followUpDate: true, followUpNote: true, status: true, patientId: true },
      });
      await tx.auditLog.create({ data: { hospitalId: actor.hospitalId, actorUserId: actor.userId, action: 'UPDATE', targetType: 'AppointmentFollowUp', targetId: appointmentId, ipAddress: ip, requestId, occurredAt: new Date() } });
      return updated;
    }));
  }

  async clearFollowUp(actor: AuthenticatedActor, appointmentId: string, ip: string, requestId: string): Promise<unknown> {
    if (actor.role !== UserRole.DOCTOR) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only a Doctor may clear a follow-up recommendation' });
    return this.inHospital(actor, actor.hospitalId, ip, requestId, () => this.prisma.withWriteContext({
      userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp: ip, requestId,
    }, async (tx) => {
      const doctor = await tx.doctor.findFirst({ where: { userId: actor.userId, isActive: true, deletedAt: null }, select: { id: true } });
      if (!doctor) throw new ForbiddenException({ code: 'DOCTOR_PROFILE_REQUIRED', message: 'Active Doctor profile is required' });
      const appointment = await tx.appointment.findFirst({ where: { id: appointmentId, hospitalId: actor.hospitalId, doctorId: doctor.id, deletedAt: null }, select: { id: true } });
      if (!appointment) throw new NotFoundException({ code: 'APPOINTMENT_NOT_FOUND', message: 'Appointment was not found or not assigned to this Doctor' });
      const updated = await tx.appointment.update({
        where: { id: appointmentId },
        data: { followUpDate: null, followUpNote: null, followUpCompletedAt: null },
        select: { id: true, followUpDate: true, followUpNote: true, status: true, patientId: true },
      });
      await tx.auditLog.create({ data: { hospitalId: actor.hospitalId, actorUserId: actor.userId, action: 'UPDATE', targetType: 'AppointmentFollowUp', targetId: appointmentId, ipAddress: ip, requestId, occurredAt: new Date() } });
      return updated;
    }));
  }

  async completeFollowUp(actor: AuthenticatedActor, appointmentId: string, ip: string, requestId: string): Promise<unknown> {
    if (actor.role !== UserRole.DOCTOR) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only a Doctor may complete a follow-up' });
    return this.inHospital(actor, actor.hospitalId, ip, requestId, () => this.prisma.withWriteContext({
      userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp: ip, requestId,
    }, async (tx) => {
      const doctor = await tx.doctor.findFirst({ where: { userId: actor.userId, isActive: true, deletedAt: null }, select: { id: true } });
      if (!doctor) throw new ForbiddenException({ code: 'DOCTOR_PROFILE_REQUIRED', message: 'Active Doctor profile is required' });
      const appointment = await tx.appointment.findFirst({ where: { id: appointmentId, hospitalId: actor.hospitalId, doctorId: doctor.id, deletedAt: null, followUpDate: { not: null } }, select: { id: true } });
      if (!appointment) throw new NotFoundException({ code: 'FOLLOW_UP_NOT_FOUND', message: 'Follow-up was not found or not assigned to this Doctor' });
      const updated = await tx.appointment.update({ where: { id: appointmentId }, data: { followUpCompletedAt: new Date() }, select: { id: true, followUpDate: true, followUpNote: true, followUpCompletedAt: true } });
      await tx.auditLog.create({ data: { hospitalId: actor.hospitalId, actorUserId: actor.userId, action: 'UPDATE', targetType: 'AppointmentFollowUp', targetId: appointmentId, ipAddress: ip, requestId, occurredAt: new Date() } });
      return updated;
    }));
  }
  async listFollowUps(actor: AuthenticatedActor, query: FollowUpListQueryDto, ip: string, requestId: string): Promise<unknown> {
    if (actor.role !== UserRole.DOCTOR) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only a Doctor may view their follow-up calendar' });
    return this.inHospital(actor, actor.hospitalId, ip, requestId, async () => {
      const doctor = await this.prisma.doctor.findFirst({ where: { userId: actor.userId, isActive: true, deletedAt: null }, select: { id: true } });
      if (!doctor) throw new ForbiddenException({ code: 'DOCTOR_PROFILE_REQUIRED', message: 'Active Doctor profile is required' });
      const hospital = await this.prisma.hospital.findUnique({ where: { id: actor.hospitalId }, select: { timezone: true } });
      if (!hospital) throw new NotFoundException({ code: 'HOSPITAL_NOT_FOUND', message: 'Hospital was not found' });
      let toBound: Date | undefined;
      if (query.to) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(query.to)) {
          const next = new Date(query.to + 'T00:00:00.000Z'); next.setUTCDate(next.getUTCDate() + 1);
          const nextDate = [String(next.getUTCFullYear()).padStart(4, '0'), String(next.getUTCMonth() + 1).padStart(2, '0'), String(next.getUTCDate()).padStart(2, '0')].join('-');
          toBound = hospitalLocalDateBoundary(nextDate, hospital.timezone);
        } else toBound = new Date(query.to);
      }
      const followUpDateFilter: Prisma.DateTimeNullableFilter = {
        not: null,
        ...(query.from ? { gte: /^\d{4}-\d{2}-\d{2}$/.test(query.from) ? hospitalLocalDateBoundary(query.from, hospital.timezone) : new Date(query.from) } : {}),
        ...(toBound ? (query.to && /^\d{4}-\d{2}-\d{2}$/.test(query.to) ? { lt: toBound } : { lte: toBound }) : {}),
      };
      const where: Prisma.AppointmentWhereInput = { hospitalId: actor.hospitalId, doctorId: doctor.id, deletedAt: null, followUpDate: followUpDateFilter };
      const page = query.page ?? 1;
      const pageSize = query.pageSize ?? 20;
      const [total, items] = await Promise.all([
        this.prisma.appointment.count({ where }),
        this.prisma.appointment.findMany({
          where,
          orderBy: { followUpDate: 'asc' },
          skip: (page - 1) * pageSize,
          take: pageSize,
          select: {
            id: true, followUpDate: true, followUpNote: true, followUpCompletedAt: true, startAt: true, endAt: true, status: true,
            patient: { select: { id: true, user: { select: { firstName: true, lastName: true } } } },
            department: { select: { id: true, name: true } },
          },
        }),
      ]);
      return { items, total, page, pageSize };
    });
  }
}
