import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { AppointmentStatus, UserRole } from '@prisma/client';
import { AuthenticatedActor } from '../src/common/auth-types';
import { PrescriptionsService } from '../src/modules/prescriptions/prescriptions.service';
import { Readable } from 'node:stream';

const doctor: AuthenticatedActor = {
  userId: 'doctor-user',
  hospitalId: 'hospital-1',
  role: UserRole.DOCTOR,
  tokenId: 'token',
  tokenVersion: '0',
  tokenExpiresAt: 1,
  email: 'doctor@example.test',
  firstName: 'Test',
  lastName: 'Doctor',
  canApproveLabReports: false,
};

function harness() {
  const record = {
    id: 'record-1',
    createdByDoctorId: 'doctor-1',
    appointment: { id: 'appointment-1', doctorId: 'doctor-1', patientId: 'patient-1', status: AppointmentStatus.IN_PROGRESS },
  };
  const prescription = {
    id: 'prescription-1',
    hospitalId: 'hospital-1',
    medicalRecordId: 'record-1',
    appointmentId: 'appointment-1',
    patientId: 'patient-1',
    doctorId: 'doctor-1',
    signedAt: new Date(),
    signedPdfStorageKey: null,
    items: [{
      id: 'item-1', medicineId: 'medicine-1', lineNumber: 1, dosage: '500 mg', frequency: 'BD',
      durationDays: 5, specialInstructions: 'Take after food', quantity: 10, quantityUnit: 'tablets',
      medicine: { id: 'medicine-1', name: 'Amoxicillin', form: 'CAPSULE', strength: '500 mg' },
    }],
  };
  const tx = {
    doctor: { findFirst: jest.fn().mockResolvedValue({ id: 'doctor-1', signatureStorageKey: 'signatures/doctor-1.svg', user: { firstName: 'Test', lastName: 'Doctor' } }) },
    medicalRecord: { findFirst: jest.fn().mockResolvedValue(record) },
    patient: { findFirst: jest.fn().mockResolvedValue({ id: 'patient-1', userId: 'patient-user', user: { firstName: 'Test', lastName: 'Patient' } }) },
    hospital: { findUnique: jest.fn().mockResolvedValue({ name: 'Test Hospital' }) },
    medicine: { findFirst: jest.fn().mockResolvedValue({ id: 'medicine-1', name: 'Amoxicillin', form: 'CAPSULE', strength: '500 mg' }) },
    prescription: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue(prescription),
      update: jest.fn().mockResolvedValue({ ...prescription, signedPdfStorageKey: 'prescriptions/hospital-1/prescription-1.pdf' }),
    },
    prescriptionItem: {
      create: jest.fn().mockResolvedValue({
        id: 'item-1', medicineId: 'medicine-1', lineNumber: 1, dosage: '500 mg', frequency: 'BD',
        durationDays: 5, specialInstructions: 'Take after food', quantity: 10, quantityUnit: 'tablets',
        routeOfAdministration: 'Oral', refillsRemaining: 1,
        medicine: { id: 'medicine-1', name: 'Amoxicillin', form: 'CAPSULE', strength: '500 mg' },
      }),
    },
    auditLog: { create: jest.fn().mockResolvedValue({ id: 'audit-1' }) },
    notification: { create: jest.fn().mockResolvedValue({ id: 'notification-1' }) },
  };
  const prisma = { withWriteContext: jest.fn((_context, callback) => callback(tx)) };
  const tenantContext = { runAsHospital: jest.fn((_actor, _hospital, _ip, _request, callback) => callback()) };
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="180" height="50"><text x="10" y="30">Dr Test Doctor</text></svg>');
  const storage = { put: jest.fn().mockResolvedValue(undefined), get: jest.fn().mockResolvedValue(Readable.from([svg])), remove: jest.fn() };
  const service = new PrescriptionsService(prisma as never, tenantContext as never, storage as never);
  return { service, tx, storage };
}

describe('PrescriptionsService', () => {
  it('creates an immutable signed prescription in the assigned in-progress encounter', async () => {
    const { service, tx, storage } = harness();
    await expect(service.create(doctor, {
      appointmentId: 'appointment-1',
      medicalRecordId: 'record-1',
      items: [{ medicineId: 'medicine-1', dosage: '500 mg', frequency: 'BD', durationDays: 5, specialInstructions: 'Take after food', quantity: 10, quantityUnit: 'tablets' }],
    }, '127.0.0.1', 'request-id')).resolves.toMatchObject({ id: 'prescription-1', status: 'SIGNED' });
    expect(tx.prescription.create).toHaveBeenCalledTimes(1);
    expect(storage.put).toHaveBeenCalledWith('prescriptions/hospital-1/prescription-1.pdf', expect.any(Buffer), 'application/pdf');
    expect(tx.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'CREATE', targetType: 'Prescription' }) }));
  });

  it('rejects prescriptions outside the in-progress encounter lifecycle', async () => {
    const { service, tx } = harness();
    tx.medicalRecord.findFirst.mockResolvedValue({
      id: 'record-1',
      createdByDoctorId: 'doctor-1',
      appointment: { id: 'appointment-1', doctorId: 'doctor-1', patientId: 'patient-1', status: AppointmentStatus.COMPLETED },
    });
    await expect(service.create(doctor, {
      appointmentId: 'appointment-1', medicalRecordId: 'record-1',
      items: [{ medicineId: 'medicine-1', dosage: '500 mg', frequency: 'BD', durationDays: 5 }],
    }, '127.0.0.1', 'request-id')).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects an unassigned Doctor', async () => {
    const { service, tx } = harness();
    tx.medicalRecord.findFirst.mockResolvedValue({
      id: 'record-1',
      createdByDoctorId: 'other-doctor',
      appointment: { id: 'appointment-1', doctorId: 'other-doctor', patientId: 'patient-1', status: AppointmentStatus.IN_PROGRESS },
    });
    await expect(service.create(doctor, {
      appointmentId: 'appointment-1', medicalRecordId: 'record-1',
      items: [{ medicineId: 'medicine-1', dosage: '500 mg', frequency: 'BD', durationDays: 5 }],
    }, '127.0.0.1', 'request-id')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects inactive, expired-batch, or cross-hospital medicine catalogue references', async () => {
    const { service, tx } = harness();
    tx.medicine.findFirst.mockResolvedValue(null);
    await expect(service.create(doctor, {
      appointmentId: 'appointment-1', medicalRecordId: 'record-1',
      items: [{ medicineId: 'medicine-1', dosage: '500 mg', frequency: 'BD', durationDays: 5 }],
    }, '127.0.0.1', 'request-id')).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.medicine.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        isActive: true,
        batches: {
          some: {
            expiresOn: expect.objectContaining({ gt: expect.any(Date) }),
            quantityOnHand: expect.objectContaining({ gt: 0 }),
          },
        },
      }),
    }));
  });

  it('rejects prescription creation when the Doctor has no stored SVG or PNG signature', async () => {
    const { service, tx } = harness();
    tx.doctor.findFirst.mockResolvedValue({ id: 'doctor-1', signatureStorageKey: null, user: { firstName: 'Test', lastName: 'Doctor' } });
    await expect(service.create(doctor, {
      appointmentId: 'appointment-1', medicalRecordId: 'record-1',
      items: [{ medicineId: 'medicine-1', dosage: '500 mg', frequency: 'BD', durationDays: 5 }],
    }, '127.0.0.1', 'request-id')).rejects.toHaveProperty('response.code', 'DOCTOR_SIGNATURE_REQUIRED');
  });
});
