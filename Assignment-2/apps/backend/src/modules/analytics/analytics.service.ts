import { ForbiddenException, Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { InvoiceStatus, PaymentAttemptStatus, Prisma, UserRole } from '@prisma/client';
import { AuthenticatedActor } from '../../common/auth-types';
import { PrismaService } from '../prisma/prisma.service';
import { HospitalAnalyticsQueryDto } from './analytics.dto';
import { hospitalLocalDateBoundary, resolveHospitalDateRange } from './analytics.period';

type CurrencyAmountRow = { currencyCode: string; _sum: { amount: Prisma.Decimal | null } };
type HospitalAnalyticsReport = {
  timezone: string;
  period: {
    from: string | null;
    to: string | null;
    startInclusive: string | null;
    endExclusive: string;
    invoiceCountByStatus: Record<string, Record<string, number>>;
    invoiceValueByStatus: Record<string, Record<string, string>>;
    outstandingBalanceByCurrency: Record<string, string>;
    grossSuccessfulCollectionsByCurrency: Record<string, string>;
    [key: string]: unknown;
  };
  [key: string]: unknown;
};

function addAmount(target: Map<string, Prisma.Decimal>, key: string, amount: Prisma.Decimal): void {
  target.set(key, (target.get(key) ?? new Prisma.Decimal(0)).plus(amount));
}

function amountsByCurrency(target: Map<string, Prisma.Decimal>): Record<string, string> {
  return Object.fromEntries([...target.entries()].map(([currency, amount]) => [currency, amount.toFixed(2)]));
}

function groupedAmountsByCurrency(rows: CurrencyAmountRow[]): Record<string, string> {
  const totals = new Map<string, Prisma.Decimal>();
  for (const row of rows) addAmount(totals, row.currencyCode, row._sum.amount ?? new Prisma.Decimal(0));
  return amountsByCurrency(totals);
}

@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  private dateKeyAt(date: Date, timezone: string): string {
    const parts = new Intl.DateTimeFormat('en', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
    const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? '';
    return `${part('year')}-${part('month')}-${part('day')}`;
  }

  private shiftDate(date: string, days: number): string {
    const value = new Date(`${date}T00:00:00.000Z`);
    value.setUTCDate(value.getUTCDate() + days);
    return [String(value.getUTCFullYear()).padStart(4, '0'), String(value.getUTCMonth() + 1).padStart(2, '0'), String(value.getUTCDate()).padStart(2, '0')].join('-');
  }

  async hospitalDashboard(actor: AuthenticatedActor): Promise<Record<string, unknown>> {
    if (actor.role !== UserRole.HOSPITAL_ADMIN) {
      throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'The Hospital Admin dashboard requires Hospital Admin' });
    }
    const hospital = await this.prisma.hospital.findUnique({ where: { id: actor.hospitalId }, select: { timezone: true } });
    if (!hospital) throw new NotFoundException({ code: 'HOSPITAL_NOT_FOUND', message: 'Hospital was not found' });
    try { new Intl.DateTimeFormat('en-US', { timeZone: hospital.timezone }); }
    catch { throw new InternalServerErrorException({ code: 'INVALID_HOSPITAL_TIMEZONE', message: 'The hospital reporting timezone is not configured correctly' }); }
    const now = new Date();
    const today = this.dateKeyAt(now, hospital.timezone);
    const weekStart = this.shiftDate(today, -6);
    const todayStart = hospitalLocalDateBoundary(today, hospital.timezone);
    const tomorrowStart = hospitalLocalDateBoundary(this.shiftDate(today, 1), hospital.timezone);
    const [analytics, patientsToday, patientsWithAppointments, collectionsToday] = await Promise.all([
      this.hospital(actor, { from: weekStart, to: today }),
      this.prisma.patient.count({ where: { hospitalId: actor.hospitalId, deletedAt: null, createdAt: { gte: todayStart, lt: tomorrowStart } } }),
      this.prisma.$transaction((tx) => tx.$queryRaw<Array<{ count: number }>>`
        SELECT COUNT(DISTINCT "patientId")::int AS "count"
          FROM "Appointment"
         WHERE "hospitalId" = ${actor.hospitalId}
           AND "deletedAt" IS NULL
           AND "status" NOT IN ('CANCELLED', 'NO_SHOW')
           AND "startAt" >= ${todayStart}
           AND "startAt" < ${tomorrowStart}`),
      this.prisma.paymentAttempt.groupBy({
        by: ['currencyCode'],
        where: { hospitalId: actor.hospitalId, status: PaymentAttemptStatus.SUCCEEDED, verifiedAt: { gte: todayStart, lt: tomorrowStart } },
        _sum: { amount: true },
      }),
    ]);
    const period = analytics.period as Record<string, unknown>;
    const byDay = period.appointmentsByDay as Array<{ date: string; count: number }>;
    return {
      ...analytics,
      today: {
        date: today,
        appointments: byDay.find((entry) => entry.date === today)?.count ?? 0,
        patientsWithAppointments: patientsWithAppointments[0]?.count ?? 0,
        patientsRegistered: patientsToday,
        grossSuccessfulCollectionsByCurrency: groupedAmountsByCurrency(collectionsToday),
      },
    };
  }

  async hospital(actor: AuthenticatedActor, query: HospitalAnalyticsQueryDto): Promise<HospitalAnalyticsReport> {
    if (actor.role !== UserRole.HOSPITAL_ADMIN && actor.role !== UserRole.ACCOUNTANT) {
      throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Hospital analytics require Hospital Admin or Accountant' });
    }
    const hospital = await this.prisma.hospital.findUnique({ where: { id: actor.hospitalId }, select: { timezone: true } });
    if (!hospital) throw new NotFoundException({ code: 'HOSPITAL_NOT_FOUND', message: 'Hospital was not found' });
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: hospital.timezone });
    } catch {
      throw new InternalServerErrorException({ code: 'INVALID_HOSPITAL_TIMEZONE', message: 'The hospital reporting timezone is not configured correctly' });
    }

    let range;
    try {
      range = resolveHospitalDateRange(query.from, query.to, hospital.timezone);
    } catch (error) {
      if (error instanceof RangeError) {
        throw new InternalServerErrorException({ code: 'INVALID_HOSPITAL_TIMEZONE', message: 'The hospital reporting timezone is not configured correctly' });
      }
      throw error;
    }

    const currentSnapshotAt = new Date();
    const endExclusive = range.endExclusive ?? currentSnapshotAt;
    const createdRange = {
      ...(range.startInclusive ? { gte: range.startInclusive } : {}),
      lt: endExclusive,
    };

    const [
      patientCount, activeDoctorCount, activeStaffCount, departmentCount, activeBedAssignments,
      patientsRegistered, doctorsCreatedAndActive, staffCreatedAndActive, departmentsCreatedAndActive,
      appointmentGroups, bedAssignmentsStarted, collectionRows,
      departmentsWithBeds, recentActivityLogs,
    ] = await Promise.all([
      this.prisma.patient.count({ where: { hospitalId: actor.hospitalId, deletedAt: null } }),
      this.prisma.doctor.count({ where: { hospitalId: actor.hospitalId, isActive: true, deletedAt: null, user: { isActive: true, deletedAt: null } } }),
      this.prisma.user.count({ where: { hospitalId: actor.hospitalId, isActive: true, deletedAt: null, role: { in: [UserRole.DOCTOR, UserRole.NURSE, UserRole.RECEPTIONIST, UserRole.LAB_TECHNICIAN, UserRole.PHARMACIST, UserRole.ACCOUNTANT] } } }),
      this.prisma.department.count({ where: { hospitalId: actor.hospitalId, isActive: true } }),
      this.prisma.bedAssignment.count({ where: { hospitalId: actor.hospitalId, endedAt: null } }),
      this.prisma.patient.count({ where: { hospitalId: actor.hospitalId, deletedAt: null, ...(createdRange ? { createdAt: createdRange } : {}) } }),
      this.prisma.doctor.count({ where: { hospitalId: actor.hospitalId, isActive: true, deletedAt: null, ...(createdRange ? { createdAt: createdRange } : {}), user: { isActive: true, deletedAt: null } } }),
      this.prisma.user.count({ where: { hospitalId: actor.hospitalId, isActive: true, deletedAt: null, role: { in: [UserRole.DOCTOR, UserRole.NURSE, UserRole.RECEPTIONIST, UserRole.LAB_TECHNICIAN, UserRole.PHARMACIST, UserRole.ACCOUNTANT] }, ...(createdRange ? { createdAt: createdRange } : {}) } }),
      this.prisma.department.count({ where: { hospitalId: actor.hospitalId, isActive: true, ...(createdRange ? { createdAt: createdRange } : {}) } }),
      this.prisma.appointment.groupBy({ by: ['status'], where: { hospitalId: actor.hospitalId, deletedAt: null, ...(createdRange ? { createdAt: createdRange } : {}) }, _count: { _all: true } }),
      this.prisma.bedAssignment.count({ where: { hospitalId: actor.hospitalId, ...(createdRange ? { startedAt: createdRange } : {}) } }),
      this.prisma.paymentAttempt.groupBy({
        by: ['currencyCode'],
        where: { hospitalId: actor.hospitalId, status: PaymentAttemptStatus.SUCCEEDED, ...(createdRange ? { verifiedAt: createdRange } : {}) },
        _sum: { amount: true },
      }),
      this.prisma.department.findMany({
        where: { hospitalId: actor.hospitalId, isActive: true },
        select: {
          id: true,
          name: true,
          rooms: {
            where: { isActive: true },
            select: {
              beds: {
                where: { isActive: true },
                select: {
                  id: true,
                  bedAssignments: {
                    where: { endedAt: null },
                    select: { id: true },
                  },
                },
              },
            },
          },
        },
      }),
      this.prisma.auditLog.findMany({
        where: { hospitalId: actor.hospitalId },
        orderBy: { occurredAt: 'desc' },
        take: 10,
        select: {
          id: true,
          action: true,
          targetType: true,
          targetId: true,
          occurredAt: true,
          actor: {
            select: {
              firstName: true,
              lastName: true,
              role: true,
            },
          },
        },
      }),
    ]);

    const appointmentsByDay: Array<{ date: string; count: number }> = [];
    if (range.from && range.to && range.startInclusive && range.endExclusive) {
      const dailyRows = await this.prisma.$transaction((tx) => tx.$queryRaw<Array<{ date: string; count: number }>>`
        SELECT to_char(("startAt" AT TIME ZONE ${hospital.timezone})::date, 'YYYY-MM-DD') AS "date",
               COUNT(*)::int AS "count"
          FROM "Appointment"
         WHERE "hospitalId" = ${actor.hospitalId}
           AND "deletedAt" IS NULL
           AND "startAt" >= ${range.startInclusive}
           AND "startAt" < ${range.endExclusive}
         GROUP BY 1
         ORDER BY 1`);
      const counts = new Map(dailyRows.map((row) => [row.date, row.count]));
      for (let date = range.from; date <= range.to; date = this.shiftDate(date, 1)) {
        appointmentsByDay.push({ date, count: counts.get(date) ?? 0 });
      }
    }

    let totalHospitalBeds = 0;
    let totalHospitalOccupiedBeds = 0;
    const departmentOccupancy = (departmentsWithBeds as Array<{
      id: string;
      name: string;
      rooms: Array<{ beds: Array<{ id: string; bedAssignments: Array<{ id: string }> }> }>;
    }>).map((dept) => {
      let deptTotalBeds = 0;
      let deptOccupiedBeds = 0;
      for (const room of dept.rooms) {
        for (const bed of room.beds) {
          deptTotalBeds += 1;
          if (bed.bedAssignments.length > 0) {
            deptOccupiedBeds += 1;
          }
        }
      }
      totalHospitalBeds += deptTotalBeds;
      totalHospitalOccupiedBeds += deptOccupiedBeds;
      const rate = deptTotalBeds > 0 ? Math.round((deptOccupiedBeds / deptTotalBeds) * 100) : 0;
      return {
        id: dept.id,
        name: dept.name,
        totalBeds: deptTotalBeds,
        occupiedBeds: deptOccupiedBeds,
        occupancyRate: rate,
      };
    });

    const invoiceFromFilter = range.startInclusive ? Prisma.sql`AND i."createdAt" >= ${range.startInclusive}` : Prisma.empty;
    const invoiceFinancialRows = await this.prisma.$transaction((tx) => tx.$queryRaw<Array<{
      currencyCode: string;
      status: InvoiceStatus;
      invoiceCount: number;
      invoiceValue: Prisma.Decimal;
      outstandingBalance: Prisma.Decimal;
    }>>(Prisma.sql`
      SELECT i."currencyCode", i."status", COUNT(i."id")::int AS "invoiceCount",
             COALESCE(SUM(i."totalAmount"), 0) AS "invoiceValue",
             COALESCE(SUM(CASE WHEN i."status" = ${InvoiceStatus.FINALIZED}::"InvoiceStatus"
               THEN GREATEST(i."totalAmount" - COALESCE(p."paidAmount", 0), 0)
               ELSE 0 END), 0) AS "outstandingBalance"
        FROM "Invoice" i
        LEFT JOIN LATERAL (
          SELECT SUM(pa."amount") AS "paidAmount"
            FROM "PaymentAttempt" pa
           WHERE pa."hospitalId" = i."hospitalId"
             AND pa."invoiceId" = i."id"
             AND pa."status" = ${PaymentAttemptStatus.SUCCEEDED}::"PaymentAttemptStatus"
             AND pa."verifiedAt" < ${endExclusive}
        ) p ON TRUE
       WHERE i."hospitalId" = ${actor.hospitalId}
         ${invoiceFromFilter}
         AND i."createdAt" < ${endExclusive}
       GROUP BY i."currencyCode", i."status"`));

    const invoiceValueByStatus = new Map<string, Map<string, Prisma.Decimal>>();
    const invoiceCountByStatus = new Map<string, Map<string, number>>();
    const outstandingByCurrency = new Map<string, Prisma.Decimal>();
    for (const row of invoiceFinancialRows) {
      const values = invoiceValueByStatus.get(row.status) ?? new Map<string, Prisma.Decimal>();
      addAmount(values, row.currencyCode, row.invoiceValue);
      invoiceValueByStatus.set(row.status, values);
      const counts = invoiceCountByStatus.get(row.status) ?? new Map<string, number>();
      counts.set(row.currencyCode, (counts.get(row.currencyCode) ?? 0) + row.invoiceCount);
      invoiceCountByStatus.set(row.status, counts);
      addAmount(outstandingByCurrency, row.currencyCode, row.outstandingBalance);
    }

    return {
      timezone: hospital.timezone,
      snapshotAsOf: currentSnapshotAt.toISOString(),
      currentSnapshot: {
        patients: patientCount,
        activeDoctors: activeDoctorCount,
        activeStaff: activeStaffCount,
        departments: departmentCount,
        activeBedAssignments,
        totalBeds: totalHospitalBeds,
        occupiedBeds: totalHospitalOccupiedBeds,
        bedOccupancyRate: totalHospitalBeds > 0 ? Math.round((totalHospitalOccupiedBeds / totalHospitalBeds) * 100) : 0,
        departmentOccupancy,
      },
      recentActivity: ((recentActivityLogs as Array<{
        id: string;
        action: string;
        targetType: string;
        targetId: string | null;
        occurredAt: Date;
        actor: { firstName: string; lastName: string; role: string } | null;
      }>) ?? []).map((log) => {
        const actorName = log.actor ? `${log.actor.firstName} ${log.actor.lastName} (${log.actor.role})` : 'System';
        return {
          id: log.id,
          action: log.action,
          targetType: log.targetType,
          targetId: log.targetId,
          occurredAt: log.occurredAt.toISOString(),
          description: `${actorName} executed ${log.action} on ${log.targetType}`,
        };
      }),
      period: {
        from: range.from ?? null,
        to: range.to ?? null,
        startInclusive: range.startInclusive?.toISOString() ?? null,
        endExclusive: endExclusive.toISOString(),
        patientsRegistered,
        doctorsCreatedAndActive,
        staffCreatedAndActive,
        departmentsCreatedAndActive,
        appointmentsByCurrentStatus: appointmentGroups.map((group) => ({ id: group.status, status: group.status, count: group._count._all })),
        ...(appointmentsByDay.length ? { appointmentsByDay } : {}),
        bedAssignmentsStarted,
        invoiceValueByStatus: Object.fromEntries([...invoiceValueByStatus.entries()].map(([status, totals]) => [status, amountsByCurrency(totals)])),
        invoiceCountByStatus: Object.fromEntries([...invoiceCountByStatus.entries()].map(([status, totals]) => [status, Object.fromEntries(totals)])),
        outstandingBalanceByCurrency: amountsByCurrency(outstandingByCurrency),
        grossSuccessfulCollectionsByCurrency: groupedAmountsByCurrency(collectionRows),
        netCollections: { available: false, reason: 'REFUNDS_NOT_MODELED' },
      },
    };
  }
}
