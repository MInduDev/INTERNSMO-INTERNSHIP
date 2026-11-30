import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { AuthenticatedActor } from '../src/common/auth-types';
import { PharmacyService } from '../src/modules/pharmacy/pharmacy.service';

const actor = (role: UserRole): AuthenticatedActor => ({
  userId: `${role.toLowerCase()}-user`,
  hospitalId: 'hospital-1',
  role,
  tokenId: 'token',
  tokenVersion: '0',
  tokenExpiresAt: 1,
  email: 'fixture@example.test',
  firstName: 'Fixture',
  lastName: 'User',
  canApproveLabReports: false,
});

describe('PharmacyService authorization and DTO guards', () => {
  const tx = {
    medicine: { findMany: jest.fn(), count: jest.fn(), findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
    medicineBatch: { findMany: jest.fn(), count: jest.fn(), findFirst: jest.fn(), create: jest.fn() },
    inventoryMovement: { findMany: jest.fn(), count: jest.fn(), findFirst: jest.fn(), create: jest.fn() },
    prescription: { findFirst: jest.fn() },
    auditLog: { create: jest.fn() },
    notification: { findFirst: jest.fn(), create: jest.fn() },
    user: { findMany: jest.fn() },
    hospital: { findFirst: jest.fn() },
  };
  const prisma = {
    ...tx,
    withWriteContext: jest.fn((_context: unknown, callback: (txValue: typeof tx) => unknown) => callback(tx)),
  };
  const tenantContext = { runAsHospital: jest.fn((_actor, _hospital, _ip, _request, callback) => callback()) };
  const service = new PharmacyService(prisma as never, tenantContext as never);

  it('allows only a Pharmacist to receive stock', async () => {
    await expect(service.receiveBatch(actor(UserRole.DOCTOR), {
      medicineId: '00000000-0000-4000-8000-000000000001',
      batchNumber: 'B1',
      manufacturedOn: '2026-01-01',
      expiresOn: '2027-01-01',
      quantity: 10,
      unitCost: 1,
      mrp: 2,
    }, '127.0.0.1', 'request')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects partial dispensing', async () => {
    prisma.prescription.findFirst.mockResolvedValue({
      id: 'prescription-1',
      signedAt: new Date(),
      items: [{ id: 'item-1', medicineId: 'medicine-1', quantity: 10, medicine: { name: 'Test' } }],
    });
    await expect(service.dispensePrescription(actor(UserRole.PHARMACIST), 'prescription-1', {
      items: [],
    }, '127.0.0.1', 'request')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects duplicate prescription dispensing', async () => {
    prisma.prescription.findFirst.mockResolvedValue({
      id: 'prescription-1',
      signedAt: new Date(),
      items: [{ id: 'item-1', medicineId: 'medicine-1', quantity: 10, medicine: { name: 'Test' } }],
    });
    prisma.inventoryMovement.findMany.mockResolvedValue([{ id: 'movement-1', availableDelta: -10 }]);
    await expect(service.dispensePrescription(actor(UserRole.PHARMACIST), 'prescription-1', {
      items: [{ prescriptionItemId: 'item-1' }],
    }, '127.0.0.1', 'request')).rejects.toBeInstanceOf(ConflictException);
  });
});
