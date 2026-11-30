import { ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { AuditAction, PaymentAttemptStatus, Prisma, UserRole } from '@prisma/client';
import bcrypt from 'bcrypt';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { AuthenticatedActor } from '../../common/auth-types';
import { TenantAccessService } from '../../common/tenant-access.service';
import { TenantContextService } from '../../common/tenant-context.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { AuthService } from '../auth/auth.service';
import { AssignBedDto, CreateBedDto, CreateDepartmentDto, CreateNurseAssignmentDto, CreateRoomDto, EndNurseAssignmentDto, OnboardHospitalDto, ProvisionStaffDto, ReassignNurseAssignmentDto, UpdateDepartmentDto, UpdateDoctorDto, UpdateHospitalSubscriptionDto, UpdateStaffDto } from './hospital.dto';

const INVITATION_TTL_SECONDS = 72 * 60 * 60;
const STAFF_ROLES = new Set<UserRole>([
  UserRole.DOCTOR, UserRole.NURSE, UserRole.RECEPTIONIST, UserRole.LAB_TECHNICIAN,
  UserRole.PHARMACIST, UserRole.ACCOUNTANT,
]);

function tokenDigest(value: string): string { return createHash('sha256').update(value).digest('hex'); }
function isUniqueViolation(error: unknown): boolean {
  return !!error && typeof error === 'object' && 'code' in error && (error as { code?: string }).code === 'P2002';
}

@Injectable()
export class HospitalsService {
  private readonly logger = new Logger(HospitalsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly tenantAccess: TenantAccessService,
    private readonly tenantContext: TenantContextService,
    private readonly auth: AuthService,
  ) {}

  async getMyHospitalContext(actor: AuthenticatedActor): Promise<{ id: string; name: string; timezone: string }> {
    const hospital = await this.prisma.hospital.findFirst({
      where: { id: actor.hospitalId, isActive: true, isPlatformTenant: false },
      select: { id: true, name: true, timezone: true },
    });
    if (!hospital) throw new NotFoundException({ code: 'HOSPITAL_NOT_FOUND', message: 'The authenticated hospital is unavailable' });
    return hospital;
  }

  async listCustomerHospitals(actor: AuthenticatedActor, query?: { page?: number; pageSize?: number }): Promise<unknown> {
    this.tenantAccess.assertPlatformAdmin(actor);
    const page = query?.page && query.page > 0 ? Number(query.page) : 1;
    const pageSize = query?.pageSize && query.pageSize > 0 ? Math.min(Number(query.pageSize), 100) : 50;
    return this.tenantContext.runAsPlatform(actor, undefined, undefined, async () => {
      const [total, items] = await Promise.all([
        this.prisma.hospital.count({ where: { isPlatformTenant: false } }),
        this.prisma.hospital.findMany({
          where: { isPlatformTenant: false },
          select: { id: true, name: true, slug: true, timezone: true, isActive: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
      ]);
      return { items, total, page, pageSize };
    });
  }

  async getPlatformSummary(actor: AuthenticatedActor, clientIp: string, requestId: string): Promise<Record<string, unknown>> {
    this.tenantAccess.assertPlatformAdmin(actor);
    return this.tenantContext.runAsPlatform(actor, clientIp, requestId, async () => {
      const [
        customerHospitals,
        activeHospitals,
        totalUsers,
        activeUsers,
        patients,
        totalInvoices,
        totalPayments,
        allHospitals,
      ] = await Promise.all([
        this.prisma.hospital.count({ where: { isPlatformTenant: false } }),
        this.prisma.hospital.count({ where: { isPlatformTenant: false, isActive: true } }),
        this.prisma.user.count({ where: { deletedAt: null, hospital: { isPlatformTenant: false } } }),
        this.prisma.user.count({ where: { deletedAt: null, isActive: true, hospital: { isPlatformTenant: false } } }),
        this.prisma.patient.count({ where: { deletedAt: null, hospital: { isPlatformTenant: false } } }),
        this.prisma.invoice.count({ where: { hospital: { isPlatformTenant: false } } }),
        this.prisma.paymentAttempt.groupBy({
          by: ['currencyCode'],
          where: { status: PaymentAttemptStatus.SUCCEEDED, hospital: { isPlatformTenant: false } },
          _sum: { amount: true },
        }),
        this.prisma.hospital.findMany({
          where: { isPlatformTenant: false },
          select: { id: true },
        }),
      ]);

      const globalCollections: Record<string, string> = {};
      for (const row of totalPayments) {
        globalCollections[row.currencyCode] = (row._sum.amount ?? 0).toString();
      }

      let subscriptionPlans: Record<string, number> | null = {
        STARTER: 0,
        PROFESSIONAL: 0,
        ENTERPRISE: 0,
      };

      if (allHospitals.length > 0) {
        const keys = allHospitals.map((h) => `hospital:subscription:${h.id}`);
        try {
          const rawPlans = await this.redis.client.mget(...keys);
          for (const raw of rawPlans) {
            if (!raw) { subscriptionPlans = null; break; }
            try {
              const parsed = JSON.parse(raw);
              const plan = String(parsed.plan ?? '').toUpperCase();
              if (!['STARTER', 'PROFESSIONAL', 'ENTERPRISE'].includes(plan)) { subscriptionPlans = null; break; }
              subscriptionPlans![plan] += 1;
            } catch {
              subscriptionPlans = null;
              break;
            }
          }
        } catch {
          subscriptionPlans = null;
        }
      }

      const trendEnd = new Date();
      const trendStart = new Date(Date.UTC(trendEnd.getUTCFullYear(), trendEnd.getUTCMonth(), trendEnd.getUTCDate() - 6));
      const trendStartUtcDate = trendStart.toISOString().slice(0, 10);
      const trendEndUtcDate = trendEnd.toISOString().slice(0, 10);
      const trends = await this.prisma.$transaction((tx) => tx.$queryRaw<Array<{ date: string; appointments: number; patients: number }>>`
        WITH days AS (
          SELECT generate_series(${trendStartUtcDate}::date, ${trendEndUtcDate}::date, interval '1 day')::date AS day
        ), appointments AS (
          SELECT ("startAt" AT TIME ZONE 'UTC')::date AS day, COUNT(*)::int AS count
            FROM "Appointment" a JOIN "Hospital" h ON h.id = a."hospitalId"
           WHERE h."isPlatformTenant" = false AND a."deletedAt" IS NULL
             AND a."startAt" >= ${trendStart} AND a."startAt" < ${trendEnd}
           GROUP BY 1
        ), patients AS (
          SELECT (p."createdAt" AT TIME ZONE 'UTC')::date AS day, COUNT(*)::int AS count
            FROM "Patient" p JOIN "Hospital" h ON h.id = p."hospitalId"
           WHERE h."isPlatformTenant" = false AND p."deletedAt" IS NULL
             AND p."createdAt" >= ${trendStart} AND p."createdAt" < ${trendEnd}
           GROUP BY 1
        )
        SELECT to_char(days.day, 'YYYY-MM-DD') AS date,
               COALESCE(appointments.count, 0)::int AS appointments,
               COALESCE(patients.count, 0)::int AS patients
          FROM days LEFT JOIN appointments USING (day) LEFT JOIN patients USING (day)
         ORDER BY days.day`);

      return {
        customerHospitals,
        activeHospitals,
        totalUsers,
        activeUsers,
        patients,
        totalInvoices,
        globalCollections,
        subscriptionPlans,
        crossHospitalTrendsUtc: trends,
      };
    });
  }

  async onboardHospital(actor: AuthenticatedActor, dto: OnboardHospitalDto, clientIp: string, requestId: string): Promise<Record<string, unknown>> {
    this.tenantAccess.assertPlatformAdmin(actor);
    const timezone = dto.timezone.trim();
    try { new Intl.DateTimeFormat('en', { timeZone: timezone }); }
    catch { throw new UnprocessableEntityException({ code: 'INVALID_TIMEZONE', message: 'Use a supported IANA time zone' }); }

    const hospitalId = randomUUID();
    const adminId = randomUUID();
    const invitationToken = randomBytes(32).toString('base64url');
    const invitationKey = `staff-invitation:${tokenDigest(invitationToken)}`;
    const inviteValue = `${hospitalId}:${adminId}`;
    const dummyPasswordHash = await bcrypt.hash(randomBytes(32).toString('base64url'), 12);
    const email = dto.adminEmail.trim();
    const now = new Date();

    const invitationStored = await this.redis.client.set(invitationKey, inviteValue, 'EX', INVITATION_TTL_SECONDS, 'NX');
    if (invitationStored !== 'OK') throw new ConflictException({ code: 'INVITATION_COLLISION', message: 'Unable to issue a unique invitation; retry the request' });
    try {
      const hospital = await this.tenantContext.runAsHospital(actor, hospitalId, clientIp, requestId, () => this.prisma.withWriteContext({
        userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId, role: actor.role,
        clientIp, requestId, platformOperation: true,
      }, async (tx) => {
        const createdHospital = await tx.hospital.create({
          data: { id: hospitalId, name: dto.name.trim(), slug: dto.slug.toLowerCase(), timezone, isActive: true, isPlatformTenant: false },
          select: { id: true, name: true, slug: true, timezone: true, isActive: true },
        });
        const admin = await tx.user.create({
          data: {
            id: adminId, hospitalId, email, passwordHash: dummyPasswordHash, role: UserRole.HOSPITAL_ADMIN,
            firstName: dto.adminFirstName.trim(), lastName: dto.adminLastName.trim(), emailVerifiedAt: null,
          },
          select: { id: true, email: true, role: true },
        });
        await tx.auditLog.create({ data: {
          hospitalId, actorUserId: actor.userId, action: 'CREATE', targetType: 'HospitalOnboarding', targetId: hospitalId,
          ipAddress: clientIp, requestId, occurredAt: now,
        } });
        return { ...createdHospital, initialAdmin: admin };
      }));
      this.logger.log(`Hospital onboarding completed for target ${hospitalId}`);
      let invitationEmailQueued = false;
      try {
        await this.auth.sendHospitalAdminInvitation(email, dto.adminFirstName.trim(), hospital.name, invitationToken);
        invitationEmailQueued = true;
      } catch (error) {
        this.logger.warn(`Hospital Admin setup email could not be queued for hospital ${hospitalId}: ${error instanceof Error ? error.message : 'unknown error'}`);
      }
      return { ...hospital, invitationToken, invitationExpiresIn: INVITATION_TTL_SECONDS, invitationEmailQueued };
    } catch (error) {
      await this.redis.client.del(invitationKey);
      if (isUniqueViolation(error)) throw new ConflictException({ code: 'HOSPITAL_OR_ACCOUNT_EXISTS', message: 'A hospital slug or administrator account already exists' });
      throw error;
    }
  }

  async reissueHospitalAdminInvitation(actor: AuthenticatedActor, hospitalId: string, clientIp: string, requestId: string): Promise<Record<string, unknown>> {
    this.tenantAccess.assertPlatformAdmin(actor);
    return this.tenantContext.runAsPlatform(actor, clientIp, requestId, async () => {
      const hospital = await this.prisma.hospital.findFirst({
        where: { id: hospitalId, isPlatformTenant: false, isActive: true },
        select: { id: true, name: true },
      });
      if (!hospital) throw new NotFoundException({ code: 'HOSPITAL_NOT_FOUND', message: 'Active customer hospital was not found' });

      const admin = await this.prisma.user.findFirst({
        where: { hospitalId, role: UserRole.HOSPITAL_ADMIN, isActive: true, deletedAt: null, emailVerifiedAt: null },
        orderBy: { createdAt: 'asc' },
        select: { id: true, email: true, firstName: true },
      });
      if (!admin) throw new NotFoundException({ code: 'PENDING_ADMIN_NOT_FOUND', message: 'No pending Hospital Admin invitation was found for this hospital' });

      const invitationToken = randomBytes(32).toString('base64url');
      const invitationKey = `staff-invitation:${tokenDigest(invitationToken)}`;
      const invitationStored = await this.redis.client.set(invitationKey, `${hospitalId}:${admin.id}`, 'EX', INVITATION_TTL_SECONDS, 'NX');
      if (invitationStored !== 'OK') throw new ConflictException({ code: 'INVITATION_COLLISION', message: 'Unable to issue a unique invitation; retry the request' });

      await this.prisma.withWriteContext({
        userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId,
        role: actor.role, clientIp, requestId, platformOperation: true,
      }, (tx) => tx.auditLog.create({ data: {
        hospitalId: actor.hospitalId, actorUserId: actor.userId, action: AuditAction.UPDATE,
        targetType: 'HospitalAdminInvitation', targetId: admin.id, ipAddress: clientIp || '127.0.0.1',
        requestId, occurredAt: new Date(),
      } }));

      let invitationEmailQueued = false;
      try {
        await this.auth.sendHospitalAdminInvitation(admin.email, admin.firstName, hospital.name, invitationToken);
        invitationEmailQueued = true;
      } catch (error) {
        this.logger.warn(`Hospital Admin setup email could not be queued for hospital ${hospitalId}: ${error instanceof Error ? error.message : 'unknown error'}`);
      }
      return { hospitalId: hospital.id, hospitalName: hospital.name, adminEmail: admin.email, invitationToken, invitationExpiresIn: INVITATION_TTL_SECONDS, invitationEmailQueued };
    });
  }

  async updateHospitalStatus(
    actor: AuthenticatedActor,
    hospitalId: string,
    isActive: boolean,
    clientIp: string,
    requestId: string,
  ): Promise<Record<string, unknown>> {
    this.tenantAccess.assertPlatformAdmin(actor);
    return this.tenantContext.runAsPlatform(actor, clientIp, requestId, async () => {
      const hospital = await this.prisma.hospital.findUnique({
        where: { id: hospitalId },
      });
      if (!hospital || hospital.isPlatformTenant) {
        throw new NotFoundException({ code: 'HOSPITAL_NOT_FOUND', message: 'Customer hospital was not found' });
      }
      return this.prisma.withWriteContext(
        { userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp, requestId },
        async (tx) => {
          const updated = await tx.hospital.update({
            where: { id: hospitalId },
            data: { isActive },
            select: { id: true, name: true, slug: true, timezone: true, isActive: true, updatedAt: true },
          });
          await tx.auditLog.create({
            data: {
              hospitalId: actor.hospitalId,
              actorUserId: actor.userId,
              action: AuditAction.UPDATE,
              targetType: 'Hospital',
              targetId: hospitalId,
              ipAddress: clientIp || '127.0.0.1',
              requestId,
              occurredAt: new Date(),
            },
          });
          return updated;
        },
      );
    });
  }

  async getHospitalSubscription(actor: AuthenticatedActor, hospitalId: string): Promise<Record<string, unknown>> {
    this.tenantAccess.assertPlatformAdmin(actor);
    const hospital = await this.prisma.hospital.findUnique({ where: { id: hospitalId } });
    if (!hospital || hospital.isPlatformTenant) {
      throw new NotFoundException({ code: 'HOSPITAL_NOT_FOUND', message: 'Customer hospital was not found' });
    }
    const raw = await this.redis.client.get(`hospital:subscription:${hospitalId}`);
    if (raw) {
      try {
        return JSON.parse(raw);
      } catch {
        // Fallback to default
      }
    }
    return {
      hospitalId,
      plan: 'STARTER',
      status: 'ACTIVE',
      updatedAt: hospital.updatedAt.toISOString(),
      notes: 'Initial standard manual subscription plan',
    };
  }

  async updateHospitalSubscription(
    actor: AuthenticatedActor,
    hospitalId: string,
    dto: UpdateHospitalSubscriptionDto,
    clientIp: string,
    requestId: string,
  ): Promise<Record<string, unknown>> {
    this.tenantAccess.assertPlatformAdmin(actor);
    const hospital = await this.prisma.hospital.findUnique({ where: { id: hospitalId } });
    if (!hospital || hospital.isPlatformTenant) {
      throw new NotFoundException({ code: 'HOSPITAL_NOT_FOUND', message: 'Customer hospital was not found' });
    }
    const payload = {
      hospitalId,
      plan: dto.plan,
      status: dto.status,
      notes: dto.notes ?? '',
      updatedAt: new Date().toISOString(),
      updatedByUserId: actor.userId,
    };
    await this.redis.client.set(`hospital:subscription:${hospitalId}`, JSON.stringify(payload));
    await this.prisma.withWriteContext(
      { userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp, requestId },
      async (tx) => {
        await tx.auditLog.create({
          data: {
            hospitalId: actor.hospitalId,
            actorUserId: actor.userId,
            action: AuditAction.UPDATE,
            targetType: 'HospitalSubscription',
            targetId: hospitalId,
            ipAddress: clientIp || '127.0.0.1',
            requestId,
            occurredAt: new Date(),
          },
        });
      },
    );
    return payload;
  }

  async provisionStaff(actor: AuthenticatedActor, hospitalId: string, dto: ProvisionStaffDto, clientIp: string, requestId: string): Promise<Record<string, unknown>> {
    if (actor.role !== UserRole.HOSPITAL_ADMIN) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Hospital Admin is required to provision staff' });
    this.tenantAccess.assertSameHospital(actor, hospitalId);
    if (!STAFF_ROLES.has(dto.role)) {
      throw new ForbiddenException({ code: 'ROLE_NOT_PROVISIONABLE', message: 'Hospital Admins may provision staff roles only; Patient, Hospital Admin and Super Admin accounts use separate flows' });
    }

    const staffId = randomUUID();
    const invitationToken = randomBytes(32).toString('base64url');
    const invitationKey = `staff-invitation:${tokenDigest(invitationToken)}`;
    const inviteValue = `${hospitalId}:${staffId}`;
    const dummyPasswordHash = await bcrypt.hash(randomBytes(32).toString('base64url'), 12);
    const invitationStored = await this.redis.client.set(invitationKey, inviteValue, 'EX', INVITATION_TTL_SECONDS, 'NX');
    if (invitationStored !== 'OK') throw new ConflictException({ code: 'INVITATION_COLLISION', message: 'Unable to issue a unique invitation; retry the request' });
    try {
      const staff = await this.prisma.withWriteContext({
        userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId,
        role: actor.role, clientIp, requestId,
      }, async (tx) => {
        if (dto.role !== UserRole.DOCTOR && (dto.specialization || dto.licenseNumber || dto.departmentId)) {
          throw new UnprocessableEntityException({ code: 'DOCTOR_PROFILE_FIELDS_REQUIRE_DOCTOR_ROLE', message: 'Doctor profile fields can only be provided when inviting a Doctor' });
        }
        if (dto.departmentId) {
          const department = await tx.department.findFirst({
            where: { id: dto.departmentId, hospitalId, isActive: true },
            select: { id: true },
          });
          if (!department) throw new NotFoundException({ code: 'DEPARTMENT_NOT_FOUND', message: 'Active department was not found in this hospital' });
        }
        const created = await tx.user.create({
          data: {
            id: staffId, hospitalId, email: dto.email.trim(), passwordHash: dummyPasswordHash, role: dto.role,
            firstName: dto.firstName.trim(), lastName: dto.lastName.trim(), emailVerifiedAt: null,
          },
          select: { id: true, hospitalId: true, email: true, role: true, firstName: true, lastName: true },
        });
        if (dto.role === UserRole.DOCTOR) {
          const doctor = await tx.doctor.create({
            data: {
              hospitalId,
              userId: created.id,
              specialization: dto.specialization?.trim() || 'General Medicine',
              licenseNumber: dto.licenseNumber?.trim() || null,
            },
            select: { id: true },
          });
          if (dto.departmentId) {
            await tx.doctorDepartment.create({
              data: { hospitalId, doctorId: doctor.id, departmentId: dto.departmentId },
            });
          }
        }
        return created;
      });
      this.logger.log(`Staff invitation created for hospital ${hospitalId} with role ${dto.role}`);
      let invitationEmailQueued = false;
      try {
        await this.auth.sendHospitalStaffInvitation(staff.email, staff.firstName, staff.role, invitationToken);
        invitationEmailQueued = true;
      } catch (error) {
        this.logger.warn(`Staff setup email could not be queued for hospital ${hospitalId}: ${error instanceof Error ? error.message : 'unknown error'}`);
      }
      return { ...staff, invitationToken, invitationExpiresIn: INVITATION_TTL_SECONDS, invitationEmailQueued };
    } catch (error) {
      await this.redis.client.del(invitationKey);
      if (isUniqueViolation(error)) throw new ConflictException({ code: 'ACCOUNT_EXISTS', message: 'An account already exists for this hospital and email' });
      throw error;
    }
  }

  async updateStaff(actor: AuthenticatedActor, userId: string, dto: UpdateStaffDto, clientIp: string, requestId: string): Promise<unknown> {
    this.assertHospitalAdmin(actor);
    if (userId === actor.userId) throw new ForbiddenException({ code: 'SELF_MANAGEMENT_NOT_ALLOWED', message: 'Hospital Admin cannot edit their own account here' });
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, clientIp, requestId, () => this.prisma.withWriteContext({
      userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp, requestId,
    }, async (tx) => {
      const existing = await tx.user.findFirst({ where: { id: userId, hospitalId: actor.hospitalId, role: { in: [...STAFF_ROLES] }, deletedAt: null } });
      if (!existing) throw new NotFoundException({ code: 'STAFF_NOT_FOUND', message: 'Staff member was not found' });
      const updated = await tx.user.update({
        where: { id: userId, hospitalId: actor.hospitalId },
        data: {
          ...(dto.firstName !== undefined ? { firstName: dto.firstName.trim() } : {}),
          ...(dto.lastName !== undefined ? { lastName: dto.lastName.trim() } : {}),
          ...(dto.phone !== undefined ? { phone: dto.phone?.trim() || null } : {}),
        },
        select: { id: true, firstName: true, lastName: true, email: true, phone: true, role: true, isActive: true },
      });
      await tx.auditLog.create({ data: { hospitalId: actor.hospitalId, actorUserId: actor.userId, action: 'UPDATE', targetType: existing.role === UserRole.DOCTOR ? 'Doctor' : 'User', targetId: userId, ipAddress: clientIp, requestId, occurredAt: new Date() } });
      return updated;
    }));
  }

  async setStaffStatus(actor: AuthenticatedActor, userId: string, isActive: boolean, clientIp: string, requestId: string): Promise<unknown> {
    this.assertHospitalAdmin(actor);
    if (userId === actor.userId) throw new ForbiddenException({ code: 'SELF_MANAGEMENT_NOT_ALLOWED', message: 'Hospital Admin cannot change their own access here' });
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, clientIp, requestId, () => this.prisma.withWriteContext({
      userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp, requestId,
    }, async (tx) => {
      const existing = await tx.user.findFirst({ where: { id: userId, hospitalId: actor.hospitalId, role: { in: [...STAFF_ROLES] }, deletedAt: null } });
      if (!existing) throw new NotFoundException({ code: 'STAFF_NOT_FOUND', message: 'Staff member was not found' });
      const updated = await tx.user.update({ where: { id: userId, hospitalId: actor.hospitalId }, data: { isActive }, select: { id: true, firstName: true, lastName: true, role: true, isActive: true } });
      if (existing.role === UserRole.DOCTOR) await tx.doctor.updateMany({ where: { hospitalId: actor.hospitalId, userId }, data: { isActive } });
      await tx.auditLog.create({ data: { hospitalId: actor.hospitalId, actorUserId: actor.userId, action: 'UPDATE', targetType: existing.role === UserRole.DOCTOR ? 'Doctor' : 'User', targetId: userId, ipAddress: clientIp, requestId, occurredAt: new Date() } });
      return updated;
    }));
  }

  async deleteStaff(actor: AuthenticatedActor, userId: string, clientIp: string, requestId: string): Promise<{ deleted: true }> {
    this.assertHospitalAdmin(actor);
    if (userId === actor.userId) throw new ForbiddenException({ code: 'SELF_MANAGEMENT_NOT_ALLOWED', message: 'Hospital Admin cannot delete their own account' });
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, clientIp, requestId, () => this.prisma.withWriteContext({
      userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp, requestId,
    }, async (tx) => {
      const existing = await tx.user.findFirst({ where: { id: userId, hospitalId: actor.hospitalId, role: { in: [...STAFF_ROLES] }, deletedAt: null } });
      if (!existing) throw new NotFoundException({ code: 'STAFF_NOT_FOUND', message: 'Staff member was not found' });
      const deletedAt = new Date();
      await tx.user.update({ where: { id: userId, hospitalId: actor.hospitalId }, data: { isActive: false, deletedAt } });
      if (existing.role === UserRole.DOCTOR) await tx.doctor.updateMany({ where: { hospitalId: actor.hospitalId, userId }, data: { isActive: false, deletedAt } });
      await tx.auditLog.create({ data: { hospitalId: actor.hospitalId, actorUserId: actor.userId, action: 'DELETE', targetType: existing.role === UserRole.DOCTOR ? 'Doctor' : 'User', targetId: userId, ipAddress: clientIp, requestId, occurredAt: deletedAt } });
      return { deleted: true as const };
    }));
  }

  async updateDoctor(actor: AuthenticatedActor, doctorId: string, dto: UpdateDoctorDto, clientIp: string, requestId: string): Promise<unknown> {
    this.assertHospitalAdmin(actor);
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, clientIp, requestId, () => this.prisma.withWriteContext({
      userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp, requestId,
    }, async (tx) => {
      const doctor = await tx.doctor.findFirst({ where: { id: doctorId, hospitalId: actor.hospitalId, deletedAt: null }, include: { user: true } });
      if (!doctor) throw new NotFoundException({ code: 'DOCTOR_NOT_FOUND', message: 'Doctor was not found' });
      if (dto.departmentId) {
        const department = await tx.department.findFirst({ where: { id: dto.departmentId, hospitalId: actor.hospitalId, isActive: true }, select: { id: true } });
        if (!department) throw new NotFoundException({ code: 'DEPARTMENT_NOT_FOUND', message: 'Active department was not found in this hospital' });
      }
      const updated = await tx.doctor.update({
        where: { id: doctorId, hospitalId: actor.hospitalId },
        data: {
          ...(dto.specialization !== undefined ? { specialization: dto.specialization.trim() } : {}),
          ...(dto.licenseNumber !== undefined ? { licenseNumber: dto.licenseNumber?.trim() || null } : {}),
        },
        select: { id: true, specialization: true, licenseNumber: true, isActive: true, user: { select: { id: true, firstName: true, lastName: true, email: true, phone: true, isActive: true } } },
      });
      if (dto.firstName !== undefined || dto.lastName !== undefined || dto.phone !== undefined) {
        await tx.user.update({ where: { id: doctor.userId, hospitalId: actor.hospitalId }, data: {
          ...(dto.firstName !== undefined ? { firstName: dto.firstName.trim() } : {}),
          ...(dto.lastName !== undefined ? { lastName: dto.lastName.trim() } : {}),
          ...(dto.phone !== undefined ? { phone: dto.phone?.trim() || null } : {}),
        } });
      }
      if (dto.departmentId !== undefined) {
        await tx.doctorDepartment.deleteMany({ where: { hospitalId: actor.hospitalId, doctorId } });
        if (dto.departmentId) await tx.doctorDepartment.create({ data: { hospitalId: actor.hospitalId, doctorId, departmentId: dto.departmentId } });
      }
      await tx.auditLog.create({ data: { hospitalId: actor.hospitalId, actorUserId: actor.userId, action: 'UPDATE', targetType: 'Doctor', targetId: doctorId, ipAddress: clientIp, requestId, occurredAt: new Date() } });
      return updated;
    }));
  }

  async setDoctorStatus(actor: AuthenticatedActor, doctorId: string, isActive: boolean, clientIp: string, requestId: string): Promise<unknown> {
    this.assertHospitalAdmin(actor);
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, clientIp, requestId, () => this.prisma.withWriteContext({
      userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp, requestId,
    }, async (tx) => {
      const doctor = await tx.doctor.findFirst({ where: { id: doctorId, hospitalId: actor.hospitalId, deletedAt: null }, select: { id: true, userId: true } });
      if (!doctor) throw new NotFoundException({ code: 'DOCTOR_NOT_FOUND', message: 'Doctor was not found' });
      const user = await tx.user.findFirst({ where: { id: doctor.userId, hospitalId: actor.hospitalId, deletedAt: null }, select: { id: true } });
      if (!user) throw new NotFoundException({ code: 'DOCTOR_NOT_FOUND', message: 'Doctor account was not found' });
      await tx.doctor.update({ where: { id: doctorId, hospitalId: actor.hospitalId }, data: { isActive } });
      await tx.user.update({ where: { id: doctor.userId, hospitalId: actor.hospitalId }, data: { isActive } });
      await tx.auditLog.create({ data: { hospitalId: actor.hospitalId, actorUserId: actor.userId, action: 'UPDATE', targetType: 'Doctor', targetId: doctorId, ipAddress: clientIp, requestId, occurredAt: new Date() } });
      return { id: doctorId, isActive };
    }));
  }

  async deleteDoctor(actor: AuthenticatedActor, doctorId: string, clientIp: string, requestId: string): Promise<{ deleted: true }> {
    this.assertHospitalAdmin(actor);
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, clientIp, requestId, () => this.prisma.withWriteContext({
      userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp, requestId,
    }, async (tx) => {
      const doctor = await tx.doctor.findFirst({ where: { id: doctorId, hospitalId: actor.hospitalId, deletedAt: null }, select: { id: true, userId: true } });
      if (!doctor) throw new NotFoundException({ code: 'DOCTOR_NOT_FOUND', message: 'Doctor was not found' });
      const deletedAt = new Date();
      await tx.doctor.update({ where: { id: doctorId, hospitalId: actor.hospitalId }, data: { isActive: false, deletedAt } });
      await tx.user.update({ where: { id: doctor.userId, hospitalId: actor.hospitalId }, data: { isActive: false, deletedAt } });
      await tx.auditLog.create({ data: { hospitalId: actor.hospitalId, actorUserId: actor.userId, action: 'DELETE', targetType: 'Doctor', targetId: doctorId, ipAddress: clientIp, requestId, occurredAt: deletedAt } });
      return { deleted: true as const };
    }));
  }

  private assertHospitalAdmin(actor: AuthenticatedActor): void {
    if (actor.role !== UserRole.HOSPITAL_ADMIN) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Hospital Admin is required' });
  }

  async listDepartments(actor: AuthenticatedActor, query?: { page?: number; pageSize?: number; search?: string; includeInactive?: boolean }): Promise<unknown> {
    if (![UserRole.HOSPITAL_ADMIN, UserRole.DOCTOR, UserRole.RECEPTIONIST, UserRole.PATIENT].some((role) => role === actor.role)) {
      throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Department listing is not permitted for this role' });
    }
    const includeInactive = actor.role === UserRole.HOSPITAL_ADMIN && query?.includeInactive === true;
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, '', '', async () => {
      const page = query?.page && query.page > 0 ? Number(query.page) : 1;
      const pageSize = query?.pageSize && query.pageSize > 0 ? Math.min(Number(query.pageSize), 500) : 50;
      const where = {
        hospitalId: actor.hospitalId,
        ...(includeInactive ? {} : { isActive: true }),
        ...(query?.search?.trim() ? { OR: [{ name: { contains: query.search.trim(), mode: 'insensitive' as const } }, { code: { contains: query.search.trim(), mode: 'insensitive' as const } }] } : {}),
      };
      const [total, items] = await Promise.all([
        this.prisma.department.count({ where }),
        this.prisma.department.findMany({
          where,
          select: { id: true, name: true, code: true, description: true, consultationFee: true, isActive: true },
          orderBy: { name: 'asc' },
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
      ]);
      return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
    });
  }

  async getDepartment(actor: AuthenticatedActor, departmentId: string): Promise<unknown> {
    this.assertHospitalAdmin(actor);
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, '', '', async () => {
      const department = await this.prisma.department.findFirst({
        where: { id: departmentId, hospitalId: actor.hospitalId },
        select: { id: true, name: true, code: true, description: true, consultationFee: true, isActive: true },
      });
      if (!department) throw new NotFoundException({ code: 'DEPARTMENT_NOT_FOUND', message: 'Department was not found' });
      return department;
    });
  }

  async createDepartment(actor: AuthenticatedActor, dto: CreateDepartmentDto, clientIp: string, requestId: string): Promise<unknown> {
    this.assertHospitalAdmin(actor);
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, clientIp, requestId, () => this.prisma.withWriteContext({
      userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp, requestId,
    }, async (tx) => {
      const department = await tx.department.create({
        data: { hospitalId: actor.hospitalId, name: dto.name.trim(), code: dto.code?.trim() || null, description: dto.description?.trim() || null, consultationFee: dto.consultationFee ?? 0 },
        select: { id: true, name: true, code: true, description: true, consultationFee: true, isActive: true },
      });
      await tx.auditLog.create({ data: { hospitalId: actor.hospitalId, actorUserId: actor.userId, action: 'CREATE', targetType: 'Department', targetId: department.id, ipAddress: clientIp, requestId, occurredAt: new Date() } });
      return department;
    }));
  }

  async updateDepartment(actor: AuthenticatedActor, departmentId: string, dto: UpdateDepartmentDto, clientIp: string, requestId: string): Promise<unknown> {
    this.assertHospitalAdmin(actor);
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, clientIp, requestId, () => this.prisma.withWriteContext({
      userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp, requestId,
    }, async (tx) => {
      const existing = await tx.department.findFirst({ where: { id: departmentId, hospitalId: actor.hospitalId } });
      if (!existing) throw new NotFoundException({ code: 'DEPARTMENT_NOT_FOUND', message: 'Department was not found' });
      const department = await tx.department.update({
        where: { id: departmentId, hospitalId: actor.hospitalId },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.code !== undefined ? { code: dto.code.trim() || null } : {}),
          ...(dto.description !== undefined ? { description: dto.description.trim() || null } : {}),
          ...(dto.consultationFee !== undefined ? { consultationFee: dto.consultationFee } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
        select: { id: true, name: true, code: true, description: true, consultationFee: true, isActive: true },
      });
      await tx.auditLog.create({ data: { hospitalId: actor.hospitalId, actorUserId: actor.userId, action: 'UPDATE', targetType: 'Department', targetId: department.id, ipAddress: clientIp, requestId, occurredAt: new Date() } });
      return department;
    }));
  }

  async listDoctors(actor: AuthenticatedActor): Promise<unknown[]> {
    if (![UserRole.HOSPITAL_ADMIN, UserRole.DOCTOR, UserRole.RECEPTIONIST, UserRole.PATIENT].some((role) => role === actor.role)) {
      throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Doctor listing is not permitted for this role' });
    }
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, '', '', () => this.prisma.doctor.findMany({
      where: {
        hospitalId: actor.hospitalId,
        deletedAt: null,
        ...(actor.role === UserRole.HOSPITAL_ADMIN ? {} : { isActive: true }),
        user: { deletedAt: null, ...(actor.role === UserRole.HOSPITAL_ADMIN ? {} : { isActive: true }) },
      },
      select: { id: true, specialization: true, licenseNumber: true, isActive: true, user: { select: { id: true, firstName: true, lastName: true, phone: true } }, doctorDepartments: { select: { department: { select: { id: true, name: true, isActive: true } } } } },
      orderBy: { user: { firstName: 'asc' } },
    }));
  }

  async listDoctorsByDirectory(actor: AuthenticatedActor, query: { hospitalId?: string; specialisation?: string; page: number; pageSize: number }) {
    if (query.hospitalId && query.hospitalId !== actor.hospitalId) {
      throw new ForbiddenException({ code: 'HOSPITAL_SCOPE_MISMATCH', message: 'Doctor listings are limited to the authenticated hospital' });
    }
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, '', '', async () => {
      const where: Prisma.DoctorWhereInput = {
        hospitalId: actor.hospitalId,
        isActive: true,
        deletedAt: null,
        user: { isActive: true, deletedAt: null },
        ...(query.specialisation?.trim() ? { specialization: { contains: query.specialisation.trim(), mode: 'insensitive' } } : {}),
      };
      const page = query.page;
      const pageSize = query.pageSize;
      const [total, items] = await Promise.all([
        this.prisma.doctor.count({ where }),
        this.prisma.doctor.findMany({
          where,
          select: { id: true, specialization: true, licenseNumber: true, isActive: true, user: { select: { id: true, firstName: true, lastName: true } }, doctorDepartments: { select: { department: { select: { id: true, name: true, isActive: true } } } } },
          orderBy: [{ user: { firstName: 'asc' } }, { user: { lastName: 'asc' } }, { id: 'asc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
      ]);
      return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
    });
  }

  async listStaff(actor: AuthenticatedActor): Promise<unknown[]> {
    this.assertHospitalAdmin(actor);
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, '', '', () => this.prisma.user.findMany({
      where: { hospitalId: actor.hospitalId, deletedAt: null, role: { in: [UserRole.DOCTOR, UserRole.NURSE, UserRole.RECEPTIONIST, UserRole.LAB_TECHNICIAN, UserRole.PHARMACIST, UserRole.ACCOUNTANT] } },
      select: { id: true, firstName: true, lastName: true, email: true, phone: true, role: true, isActive: true, emailVerifiedAt: true, createdAt: true },
      orderBy: [{ role: 'asc' }, { firstName: 'asc' }],
    }));
  }

  async listNurses(actor: AuthenticatedActor): Promise<unknown[]> {
    this.assertHospitalAdmin(actor);
    return this.prisma.user.findMany({
      where: { hospitalId: actor.hospitalId, role: UserRole.NURSE, isActive: true, deletedAt: null },
      select: { id: true, firstName: true, lastName: true, email: true, isActive: true },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
    });
  }

  async listNurseAssignments(actor: AuthenticatedActor): Promise<unknown[]> {
    this.assertHospitalAdmin(actor);
    return this.prisma.nursePatientAssignment.findMany({
      where: { hospitalId: actor.hospitalId },
      select: {
        id: true, nurseUserId: true, patientId: true, startedAt: true, endedAt: true, reason: true, endedReason: true, replacementForId: true,
        nurse: { select: { id: true, firstName: true, lastName: true } },
        patient: { select: { id: true, user: { select: { firstName: true, lastName: true } } } },
      },
      orderBy: [{ endedAt: 'asc' }, { startedAt: 'desc' }],
    });
  }

  async createNurseAssignment(actor: AuthenticatedActor, dto: CreateNurseAssignmentDto, clientIp: string, requestId: string): Promise<unknown> {
    this.assertHospitalAdmin(actor);
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, clientIp, requestId, () => this.prisma.withWriteContext({
      userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp, requestId,
    }, async (tx) => {
      const nurse = await tx.user.findFirst({ where: { id: dto.nurseUserId, hospitalId: actor.hospitalId, role: UserRole.NURSE, isActive: true, deletedAt: null }, select: { id: true } });
      if (!nurse) throw new NotFoundException({ code: 'NURSE_NOT_FOUND', message: 'Active Nurse was not found' });
      const patient = await tx.patient.findFirst({ where: { id: dto.patientId, hospitalId: actor.hospitalId, deletedAt: null }, select: { id: true } });
      if (!patient) throw new NotFoundException({ code: 'PATIENT_NOT_FOUND', message: 'Patient was not found' });
      const existing = await tx.nursePatientAssignment.findFirst({ where: { hospitalId: actor.hospitalId, nurseUserId: nurse.id, patientId: patient.id, endedAt: null } });
      if (existing) throw new ConflictException({ code: 'NURSE_ASSIGNMENT_EXISTS', message: 'The Nurse already has an active assignment for this patient' });
      const assignment = await tx.nursePatientAssignment.create({
        data: { hospitalId: actor.hospitalId, nurseUserId: nurse.id, patientId: patient.id, assignedByUserId: actor.userId, reason: dto.reason?.trim() || null },
      });
      await tx.auditLog.create({ data: { hospitalId: actor.hospitalId, actorUserId: actor.userId, action: 'CREATE', targetType: 'NursePatientAssignment', targetId: assignment.id, ipAddress: clientIp, requestId, occurredAt: new Date() } });
      return assignment;
    }));
  }

  async reassignNurseAssignment(actor: AuthenticatedActor, assignmentId: string, dto: ReassignNurseAssignmentDto, clientIp: string, requestId: string): Promise<unknown> {
    this.assertHospitalAdmin(actor);
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, clientIp, requestId, () => this.prisma.withWriteContext({
      userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp, requestId,
    }, async (tx) => {
      const current = await tx.nursePatientAssignment.findFirst({ where: { id: assignmentId, hospitalId: actor.hospitalId, endedAt: null } });
      if (!current) throw new NotFoundException({ code: 'NURSE_ASSIGNMENT_NOT_FOUND', message: 'Active Nurse assignment was not found' });
      const nurse = await tx.user.findFirst({ where: { id: dto.nurseUserId, hospitalId: actor.hospitalId, role: UserRole.NURSE, isActive: true, deletedAt: null }, select: { id: true } });
      if (!nurse) throw new NotFoundException({ code: 'NURSE_NOT_FOUND', message: 'Active Nurse was not found' });
      const duplicate = await tx.nursePatientAssignment.findFirst({ where: { hospitalId: actor.hospitalId, nurseUserId: nurse.id, patientId: current.patientId, endedAt: null } });
      if (duplicate) throw new ConflictException({ code: 'NURSE_ASSIGNMENT_EXISTS', message: 'The replacement Nurse already has an active assignment for this patient' });
      const now = new Date();
      const ended = await tx.nursePatientAssignment.update({ where: { id: current.id, hospitalId: actor.hospitalId }, data: { endedAt: now, endedByUserId: actor.userId, endedReason: dto.reason?.trim() || 'Reassigned by Hospital Admin', reassignedByUserId: actor.userId } });
      const replacement = await tx.nursePatientAssignment.create({
        data: { hospitalId: actor.hospitalId, nurseUserId: nurse.id, patientId: current.patientId, assignedByUserId: actor.userId, reassignedByUserId: actor.userId, reason: dto.reason?.trim() || null, replacementForId: current.id },
      });
      await tx.auditLog.createMany({ data: [
        { hospitalId: actor.hospitalId, actorUserId: actor.userId, action: 'UPDATE', targetType: 'NursePatientAssignment', targetId: ended.id, ipAddress: clientIp, requestId, occurredAt: now },
        { hospitalId: actor.hospitalId, actorUserId: actor.userId, action: 'CREATE', targetType: 'NursePatientAssignment', targetId: replacement.id, ipAddress: clientIp, requestId, occurredAt: now },
      ] });
      return replacement;
    }));
  }

  async endNurseAssignment(actor: AuthenticatedActor, assignmentId: string, dto: EndNurseAssignmentDto, clientIp: string, requestId: string): Promise<unknown> {
    this.assertHospitalAdmin(actor);
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, clientIp, requestId, () => this.prisma.withWriteContext({
      userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp, requestId,
    }, async (tx) => {
      const current = await tx.nursePatientAssignment.findFirst({ where: { id: assignmentId, hospitalId: actor.hospitalId, endedAt: null } });
      if (!current) throw new NotFoundException({ code: 'NURSE_ASSIGNMENT_NOT_FOUND', message: 'Active Nurse assignment was not found' });
      const ended = await tx.nursePatientAssignment.update({ where: { id: current.id, hospitalId: actor.hospitalId }, data: { endedAt: new Date(), endedByUserId: actor.userId, endedReason: dto.reason?.trim() || null } });
      await tx.auditLog.create({ data: { hospitalId: actor.hospitalId, actorUserId: actor.userId, action: 'UPDATE', targetType: 'NursePatientAssignment', targetId: ended.id, ipAddress: clientIp, requestId, occurredAt: new Date() } });
      return ended;
    }));
  }

  async listNurseAssignedPatients(actor: AuthenticatedActor): Promise<unknown[]> {
    if (actor.role !== UserRole.NURSE) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Nurse role is required' });
    return this.prisma.nursePatientAssignment.findMany({
      where: { hospitalId: actor.hospitalId, nurseUserId: actor.userId, endedAt: null },
      select: { id: true, startedAt: true, patient: { select: { id: true, user: { select: { firstName: true, lastName: true } } } } },
      orderBy: { startedAt: 'desc' },
    });
  }

  async getNursePatientLocation(actor: AuthenticatedActor, patientId: string): Promise<unknown> {
    if (actor.role !== UserRole.NURSE) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Nurse role is required' });
    const assignment = await this.prisma.nursePatientAssignment.findFirst({ where: { hospitalId: actor.hospitalId, nurseUserId: actor.userId, patientId, endedAt: null } });
    if (!assignment) throw new ForbiddenException({ code: 'NURSE_ASSIGNMENT_REQUIRED', message: 'The patient is not actively assigned to this Nurse' });
    const bedAssignment = await this.prisma.bedAssignment.findFirst({
      where: { hospitalId: actor.hospitalId, patientId, endedAt: null },
      select: { id: true, startedAt: true, bed: { select: { id: true, label: true, room: { select: { id: true, code: true, name: true, floorLabel: true } } } } },
    });
    return { patientId, location: bedAssignment ? bedAssignment.bed : null };
  }

  async listRooms(actor: AuthenticatedActor, query?: { page?: number; pageSize?: number }): Promise<unknown> {
    this.assertHospitalAdmin(actor);
    const page = query?.page && query.page > 0 ? Number(query.page) : 1;
    const pageSize = query?.pageSize && query.pageSize > 0 ? Math.min(Number(query.pageSize), 500) : 50;
    const where = { hospitalId: actor.hospitalId, isActive: true };
    const [total, items] = await Promise.all([
      this.prisma.room.count({ where }),
      this.prisma.room.findMany({
        where,
        select: { id: true, departmentId: true, department: { select: { name: true } }, code: true, name: true, floorLabel: true, isActive: true, _count: { select: { beds: true } } },
        orderBy: { code: 'asc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
  }
  async createRoom(actor: AuthenticatedActor, dto: CreateRoomDto, clientIp: string, requestId: string): Promise<unknown> {
    this.assertHospitalAdmin(actor);
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, clientIp, requestId, () => this.prisma.withWriteContext({
      userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp, requestId,
    }, async (tx) => {
      if (dto.departmentId) {
        const department = await tx.department.findFirst({ where: { id: dto.departmentId, hospitalId: actor.hospitalId, isActive: true }, select: { id: true } });
        if (!department) throw new NotFoundException({ code: 'DEPARTMENT_NOT_FOUND', message: 'Department was not found' });
      }
      const room = await tx.room.create({
        data: {
          hospitalId: actor.hospitalId,
          departmentId: dto.departmentId ?? null,
          code: dto.code.trim(),
          name: dto.name?.trim() || null,
          floorLabel: dto.floorLabel?.trim() || null,
          beds: { create: Array.from({ length: dto.totalBeds ?? 1 }, (_, index) => ({ hospitalId: actor.hospitalId, label: String(index + 1) })) },
        },
        select: { id: true, departmentId: true, code: true, name: true, floorLabel: true, isActive: true, _count: { select: { beds: true } } },
      });
      await tx.auditLog.create({ data: { hospitalId: actor.hospitalId, actorUserId: actor.userId, action: 'CREATE', targetType: 'Room', targetId: room.id, ipAddress: clientIp, requestId, occurredAt: new Date() } });
      return room;
    }));
  }

  async listBeds(actor: AuthenticatedActor): Promise<unknown[]> {
    this.assertHospitalAdmin(actor);
    return this.prisma.bed.findMany({
      where: { hospitalId: actor.hospitalId, isActive: true },
      select: { id: true, label: true, isActive: true, room: { select: { id: true, code: true, name: true } }, bedAssignments: { where: { endedAt: null }, select: { id: true, patientId: true, startedAt: true, patient: { select: { id: true, user: { select: { firstName: true, lastName: true } } } } } } },
      orderBy: { label: 'asc' },
    });
  }

  async createBed(actor: AuthenticatedActor, dto: CreateBedDto, clientIp: string, requestId: string): Promise<unknown> {
    this.assertHospitalAdmin(actor);
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, clientIp, requestId, () => this.prisma.withWriteContext({
      userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp, requestId,
    }, async (tx) => {
      const room = await tx.room.findFirst({ where: { id: dto.roomId, hospitalId: actor.hospitalId, isActive: true } });
      if (!room) throw new NotFoundException({ code: 'ROOM_NOT_FOUND', message: 'Room was not found' });
      const bed = await tx.bed.create({ data: { hospitalId: actor.hospitalId, roomId: room.id, label: dto.label.trim() }, select: { id: true, label: true, isActive: true, roomId: true } });
      await tx.auditLog.create({ data: { hospitalId: actor.hospitalId, actorUserId: actor.userId, action: 'CREATE', targetType: 'Bed', targetId: bed.id, ipAddress: clientIp, requestId, occurredAt: new Date() } });
      return bed;
    }));
  }

  async assignBed(actor: AuthenticatedActor, bedId: string, dto: AssignBedDto, clientIp: string, requestId: string): Promise<unknown> {
    this.assertHospitalAdmin(actor);
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, clientIp, requestId, async () => {
      try {
        return await this.prisma.withWriteContext({
          userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp, requestId,
        }, async (tx) => {
          const beds = await tx.$queryRaw<Array<{ id: string }>>`
            SELECT "id" FROM "Bed"
             WHERE "hospitalId" = ${actor.hospitalId} AND "id" = ${bedId} AND "isActive" = TRUE
             FOR UPDATE`;
          if (!beds.length) throw new NotFoundException({ code: 'BED_NOT_FOUND', message: 'Bed was not found' });

          const patients = await tx.$queryRaw<Array<{ id: string }>>`
            SELECT "id" FROM "Patient"
             WHERE "hospitalId" = ${actor.hospitalId} AND "id" = ${dto.patientId} AND "deletedAt" IS NULL
             FOR UPDATE`;
          if (!patients.length) throw new NotFoundException({ code: 'PATIENT_NOT_FOUND', message: 'Patient was not found' });

          const activeOnBed = await tx.bedAssignment.findFirst({ where: { hospitalId: actor.hospitalId, bedId, endedAt: null } });
          if (activeOnBed) throw new ConflictException({ code: 'BED_OCCUPIED', message: 'The bed already has an active patient assignment' });
          const activeForPatient = await tx.bedAssignment.findFirst({ where: { hospitalId: actor.hospitalId, patientId: dto.patientId, endedAt: null } });
          if (activeForPatient) throw new ConflictException({ code: 'PATIENT_ALREADY_ASSIGNED', message: 'The patient already has an active bed assignment' });
          const assignment = await tx.bedAssignment.create({
            data: { hospitalId: actor.hospitalId, bedId, patientId: dto.patientId, assignedByUserId: actor.userId, startedAt: new Date(), reason: dto.reason?.trim() || null },
            select: { id: true, bedId: true, patientId: true, startedAt: true, reason: true },
          });
          await tx.auditLog.create({ data: { hospitalId: actor.hospitalId, actorUserId: actor.userId, action: 'CREATE', targetType: 'BedAssignment', targetId: assignment.id, ipAddress: clientIp, requestId, occurredAt: new Date() } });
          return assignment;
        });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        const activeOnBed = await this.prisma.bedAssignment.findFirst({ where: { hospitalId: actor.hospitalId, bedId, endedAt: null }, select: { id: true } });
        if (activeOnBed) throw new ConflictException({ code: 'BED_OCCUPIED', message: 'The bed already has an active patient assignment' });
        const activeForPatient = await this.prisma.bedAssignment.findFirst({ where: { hospitalId: actor.hospitalId, patientId: dto.patientId, endedAt: null }, select: { id: true } });
        if (activeForPatient) throw new ConflictException({ code: 'PATIENT_ALREADY_ASSIGNED', message: 'The patient already has an active bed assignment' });
        throw error;
      }
    });
  }

  async releaseBed(actor: AuthenticatedActor, bedId: string, assignmentId: string, clientIp: string, requestId: string): Promise<unknown> {
    this.assertHospitalAdmin(actor);
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, clientIp, requestId, () => this.prisma.withWriteContext({
      userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp, requestId,
    }, async (tx) => {
      const beds = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "Bed"
         WHERE "hospitalId" = ${actor.hospitalId} AND "id" = ${bedId}
         FOR UPDATE`;
      if (!beds.length) throw new NotFoundException({ code: 'BED_NOT_FOUND', message: 'Bed was not found' });
      const assignment = await tx.bedAssignment.findFirst({ where: { id: assignmentId, bedId, hospitalId: actor.hospitalId, endedAt: null } });
      if (!assignment) throw new NotFoundException({ code: 'BED_ASSIGNMENT_NOT_FOUND', message: 'Active bed assignment was not found' });
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "Patient"
         WHERE "hospitalId" = ${actor.hospitalId} AND "id" = ${assignment.patientId}
         FOR UPDATE`;
      const activeAssignment = await tx.bedAssignment.findFirst({ where: { id: assignmentId, bedId, hospitalId: actor.hospitalId, endedAt: null } });
      if (!activeAssignment) throw new NotFoundException({ code: 'BED_ASSIGNMENT_NOT_FOUND', message: 'Active bed assignment was not found' });
      const updated = await tx.bedAssignment.update({ where: { id: assignmentId, hospitalId: actor.hospitalId }, data: { endedAt: new Date(), releasedByUserId: actor.userId }, select: { id: true, bedId: true, patientId: true, startedAt: true, endedAt: true } });
      await tx.auditLog.create({ data: { hospitalId: actor.hospitalId, actorUserId: actor.userId, action: 'UPDATE', targetType: 'BedAssignment', targetId: assignment.id, ipAddress: clientIp, requestId, occurredAt: new Date() } });
      return updated;
    }));
  }
}
