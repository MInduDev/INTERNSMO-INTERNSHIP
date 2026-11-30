import { InternalServerErrorException } from '@nestjs/common';
import { InvoiceStatus, PaymentAttemptStatus, Prisma, UserRole } from '@prisma/client';
import { AuthenticatedActor } from '../src/common/auth-types';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import { HospitalAnalyticsQueryDto } from '../src/modules/analytics/analytics.dto';
import { AnalyticsService } from '../src/modules/analytics/analytics.service';

function analyticsPrisma(timezone = 'Asia/Kolkata') {
  const queryRaw = jest.fn()
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([
      { currencyCode: 'INR', status: InvoiceStatus.FINALIZED, invoiceCount: 1, invoiceValue: new Prisma.Decimal('100.00'), outstandingBalance: new Prisma.Decimal('65.00') },
      { currencyCode: 'INR', status: InvoiceStatus.DRAFT, invoiceCount: 1, invoiceValue: new Prisma.Decimal('80.00'), outstandingBalance: new Prisma.Decimal('0.00') },
    ]);
  return {
    hospital: { findUnique: jest.fn().mockResolvedValue({ timezone }) },
    patient: { count: jest.fn().mockResolvedValue(1) },
    doctor: { count: jest.fn().mockResolvedValue(1) },
    user: { count: jest.fn().mockResolvedValue(1) },
    department: { count: jest.fn().mockResolvedValue(1), findMany: jest.fn().mockResolvedValue([]) },
    auditLog: { findMany: jest.fn().mockResolvedValue([]) },
    bedAssignment: { count: jest.fn().mockResolvedValue(1) },
    appointment: { groupBy: jest.fn().mockResolvedValue([]) },
    invoice: {
      findMany: jest.fn().mockResolvedValue([
        { id: 'invoice-finalized', status: InvoiceStatus.FINALIZED, currencyCode: 'INR', totalAmount: new Prisma.Decimal('100.00') },
        { id: 'invoice-draft', status: InvoiceStatus.DRAFT, currencyCode: 'INR', totalAmount: new Prisma.Decimal('80.00') },
      ]),
    },
    paymentAttempt: {
      groupBy: jest.fn()
        .mockResolvedValueOnce([{ currencyCode: 'INR', _sum: { amount: new Prisma.Decimal('35.00') } }]),
    },
    $transaction: jest.fn((callback: (tx: { $queryRaw: jest.Mock }) => unknown) =>
      callback({ $queryRaw: queryRaw })),
    $queryRaw: queryRaw,
  };
}

const actor: AuthenticatedActor = {
  userId: 'admin-user',
  hospitalId: 'hospital-1',
  role: UserRole.HOSPITAL_ADMIN,
  tokenId: 'token',
  tokenVersion: '0',
  tokenExpiresAt: 2_000_000_000,
  email: 'admin@example.test',
  firstName: 'Hospital',
  lastName: 'Admin',
  canApproveLabReports: false,
};

describe('AnalyticsService', () => {
  it('uses half-open local-date bounds and calculates invoice balances from successful payments', async () => {
    const prisma = analyticsPrisma();
    const service = new AnalyticsService(prisma as unknown as PrismaService);
    const result = await service.hospital(actor, { from: '2026-11-25', to: '2026-11-25' } satisfies HospitalAnalyticsQueryDto) as unknown as {
      timezone: string;
      currentSnapshot: { patients: number };
      period: {
        startInclusive: string;
        endExclusive: string;
        invoiceValueByStatus: Record<string, Record<string, string>>;
        outstandingBalanceByCurrency: Record<string, string>;
        grossSuccessfulCollectionsByCurrency: Record<string, string>;
        netCollections: { available: boolean; reason: string };
      };
    };

    expect(result.timezone).toBe('Asia/Kolkata');
    expect(result.currentSnapshot.patients).toBe(1);
    expect(result.period.startInclusive).toBe('2026-11-24T18:30:00.000Z');
    expect(result.period.endExclusive).toBe('2026-11-25T18:30:00.000Z');
    expect(result.period.invoiceValueByStatus).toEqual({
      [InvoiceStatus.FINALIZED]: { INR: '100.00' },
      [InvoiceStatus.DRAFT]: { INR: '80.00' },
    });
    expect(result.period.outstandingBalanceByCurrency).toEqual({ INR: '65.00' });
    expect(result.period.grossSuccessfulCollectionsByCurrency).toEqual({ INR: '35.00' });
    expect(result.period.netCollections).toEqual({ available: false, reason: 'REFUNDS_NOT_MODELED' });

    const mockPrisma = prisma as unknown as ReturnType<typeof analyticsPrisma>;
    const appointmentWhere = mockPrisma.appointment.groupBy.mock.calls[0][0].where;
    expect(appointmentWhere.createdAt).toEqual({
      gte: new Date('2026-11-24T18:30:00.000Z'),
      lt: new Date('2026-11-25T18:30:00.000Z'),
    });
    expect(mockPrisma.patient.count.mock.calls[1][0].where.createdAt).toEqual(appointmentWhere.createdAt);
    expect(mockPrisma.doctor.count.mock.calls[1][0].where.createdAt).toEqual(appointmentWhere.createdAt);
    expect(mockPrisma.user.count.mock.calls[1][0].where.createdAt).toEqual(appointmentWhere.createdAt);
    expect(mockPrisma.department.count.mock.calls[1][0].where.createdAt).toEqual(appointmentWhere.createdAt);
    expect(mockPrisma.bedAssignment.count.mock.calls[1][0].where.startedAt).toEqual(appointmentWhere.createdAt);
    expect(mockPrisma.paymentAttempt.groupBy.mock.calls[0][0].where.verifiedAt).toEqual(appointmentWhere.createdAt);
    expect(mockPrisma.paymentAttempt.groupBy.mock.calls[0][0].where.status).toBe(PaymentAttemptStatus.SUCCEEDED);
    expect(mockPrisma.$queryRaw).toHaveBeenCalledTimes(2);
  });

  it('fails explicitly when the hospital timezone is missing or invalid', async () => {
    const prisma = analyticsPrisma('');
    const service = new AnalyticsService(prisma as unknown as PrismaService);

    await expect(service.hospital(actor, {})).rejects.toThrow(InternalServerErrorException);
  });
});
