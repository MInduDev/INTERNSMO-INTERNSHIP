import { ForbiddenException } from '@nestjs/common';
import { LabOrderStatus, LabResultStatus, LabTestStatus, UserRole } from '@prisma/client';
import { LaboratoryService } from '../src/modules/laboratory/laboratory.service';
import { AuthenticatedActor } from '../src/common/auth-types';

const actor = (role: UserRole, canApproveLabReports = false): AuthenticatedActor => ({
  userId: `${role.toLowerCase()}-user`,
  hospitalId: 'hospital-1',
  role,
  tokenId: 'token',
  tokenVersion: '0',
  tokenExpiresAt: 1,
  email: `${role.toLowerCase()}@example.test`,
  firstName: 'Test',
  lastName: role,
  canApproveLabReports,
});

function harness() {
  const tx = {
    doctor: { findFirst: jest.fn().mockResolvedValue({ id: 'doctor-1' }) },
    medicalRecord: { findFirst: jest.fn().mockResolvedValue({ id: 'record-1', createdByDoctorId: 'doctor-1', appointment: { id: 'appointment-1', doctorId: 'doctor-1', patientId: 'patient-1', status: 'IN_PROGRESS' } }) },
    labTest: { findMany: jest.fn().mockResolvedValue([{ id: 'test-1', isActive: true }, { id: 'test-2', isActive: true }]), findFirst: jest.fn().mockResolvedValue({ id: 'test-1', isActive: true }) },
    labOrder: { create: jest.fn().mockResolvedValue({ id: 'order-1', status: LabOrderStatus.ORDERED }), findFirst: jest.fn().mockResolvedValue({ id: 'order-1', status: LabOrderStatus.ORDERED, sampleCollectedAt: null, orderedByUserId: 'doctor-user', patientId: 'patient-1', appointment: { doctorId: 'doctor-1' } }), update: jest.fn().mockResolvedValue({ id: 'order-1', status: LabOrderStatus.SAMPLE_COLLECTED }) },
    labOrderTest: {
      create: jest.fn().mockResolvedValue({ id: 'order-test-1', status: LabTestStatus.PENDING }),
      findFirst: jest.fn().mockResolvedValue({
        id: 'order-test-1',
        labTestId: 'test-1',
        status: LabTestStatus.PENDING,
        labTest: { id: 'test-1', code: 'HB', name: 'Haemoglobin' },
        order: { sampleCollectedAt: new Date(), patientId: 'patient-1' },
      }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      update: jest.fn().mockResolvedValue({ id: 'order-test-1', status: LabTestStatus.PROCESSING }),
    },
    labResult: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: 'result-1', revision: 1, status: LabResultStatus.DRAFT }), update: jest.fn().mockResolvedValue({ id: 'result-1', revision: 1, status: LabResultStatus.SUBMITTED }) },
    labResultObservation: { create: jest.fn().mockResolvedValue({ id: 'observation-1' }) },
    labReferenceRange: { findFirst: jest.fn().mockResolvedValue(null) },
    auditLog: { create: jest.fn().mockResolvedValue({ id: 'audit-1' }) },
    notification: { create: jest.fn().mockResolvedValue({ id: 'notification-1' }) },
    patient: { findFirst: jest.fn().mockResolvedValue({ id: 'patient-1', userId: 'patient-user' }) },
    $queryRaw: jest.fn().mockResolvedValue([{ ciphertext: new Uint8Array([1, 2, 3]) }]),
  };
  const prisma = { withWriteContext: jest.fn((_context, callback) => callback(tx)) };
  const tenantContext = { runAsHospital: jest.fn((_actor, _hospital, _ip, _request, callback) => callback()) };
  const config = { get: jest.fn((key: string) => key === 'CLINICAL_ENCRYPTION_KEY' ? '0123456789abcdef0123456789abcdef' : '1') };
  const storage = { put: jest.fn(), get: jest.fn(), remove: jest.fn() };
  const service = new LaboratoryService(prisma as never, tenantContext as never, config as never, storage as never);
  return { service, tx };
}

describe('LaboratoryService', () => {
  it('allows only a Doctor to create an encounter-linked order', async () => {
    const { service } = harness();
    await expect(service.createOrder(actor(UserRole.NURSE), { appointmentId: 'appointment-1', medicalRecordId: 'record-1', labTestIds: ['test-1'] }, '127.0.0.1', 'request')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects collection by an unauthorized role', async () => {
    const { service } = harness();
    await expect(service.collect(actor(UserRole.NURSE), 'order-1', { sampleIdentifier: 'LAB-1' }, '127.0.0.1', 'request')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('allows a Lab Technician to start processing only for a collected order', async () => {
    const { service, tx } = harness();
    tx.labOrder.findFirst.mockResolvedValue({ id: 'order-1', status: LabOrderStatus.SAMPLE_COLLECTED, sampleCollectedAt: new Date() });
    tx.labOrderTest.findFirst.mockResolvedValue({ id: 'order-test-1', status: LabTestStatus.PENDING });
    await expect(service.startProcessing(actor(UserRole.LAB_TECHNICIAN), 'order-1', 'order-test-1', '127.0.0.1', 'request')).resolves.toMatchObject({ id: 'order-test-1' });
  });

  it('requires approval capability for result review', async () => {
    const { service } = harness();
    await expect(service.reviewLatest(actor(UserRole.LAB_TECHNICIAN, false), 'order-1', 'order-test-1', { status: 'APPROVED' }, '127.0.0.1', 'request')).rejects.toBeInstanceOf(ForbiddenException);
  });
});
