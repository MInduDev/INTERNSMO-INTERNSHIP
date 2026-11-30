import { ForbiddenException } from '@nestjs/common';
import { AppointmentStatus, MedicalEntryType, UserRole } from '@prisma/client';
import { AuthenticatedActor } from '../src/common/auth-types';
import { MedicalRecordsService } from '../src/modules/medical-records/medical-records.service';

const actor: AuthenticatedActor = {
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
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
    appointment: {
      findFirst: jest.fn()
        .mockResolvedValueOnce({ id: 'appointment-1', doctorId: 'doctor-1', patientId: 'patient-1' })
        .mockResolvedValueOnce({ id: 'appointment-1', doctorId: 'doctor-1', patientId: 'patient-1', status: AppointmentStatus.CONFIRMED }),
      findFirstOrThrow: jest.fn().mockResolvedValue({ id: 'appointment-1', doctorId: 'doctor-1', patientId: 'patient-1', status: AppointmentStatus.CONFIRMED }),
      update: jest.fn().mockResolvedValue({}),
    },
    doctor: { findFirst: jest.fn().mockResolvedValue({ id: 'doctor-1' }) },
    medicalRecord: {
      create: jest.fn().mockResolvedValue({ id: 'record-1', appointmentId: 'appointment-1' }),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    medicalRecordEntry: {
      create: jest.fn().mockImplementation(({ data }) => Promise.resolve({
        id: 'entry-1',
        medicalRecordId: data.medicalRecordId,
        authoredByUserId: data.authoredByUserId,
        entryType: data.entryType,
        capturedAt: data.capturedAt,
        payloadCiphertext: data.payloadCiphertext,
        systolicMmHg: null,
        diastolicMmHg: null,
        pulseBpm: null,
        temperatureC: null,
        spo2Percent: null,
        heightCm: null,
        weightKg: null,
        bmi: null,
      })),
    },
  };
  const prisma = {
    withWriteContext: jest.fn((_context, callback) => callback(tx)),
  };
  const tenantContext = { runAsHospital: jest.fn((_actor, _hospital, _ip, _request, callback) => callback()) };
  const config = { get: jest.fn((key: string) => key === 'CLINICAL_ENCRYPTION_KEY' ? '0123456789abcdef0123456789abcdef' : '1') };
  const storage = { put: jest.fn(), get: jest.fn(), remove: jest.fn() };
  const tenantAccess = { resolveHospitalId: jest.fn(() => actor.hospitalId) };
  const service = new MedicalRecordsService(
    prisma as never,
    tenantAccess as never,
    tenantContext as never,
    config as never,
    storage as never,
  );
  return { service, tx, prisma, tenantContext, config, storage };
}

describe('MedicalRecordsService', () => {
  it('creates exactly one record while atomically starting an assigned confirmed appointment', async () => {
    const { service, tx } = harness();
    await expect(service.startEncounter(actor, 'appointment-1', '127.0.0.1', 'request-id')).resolves.toMatchObject({ id: 'record-1' });
    expect(tx.appointment.update).toHaveBeenCalledWith(expect.objectContaining({ data: { status: AppointmentStatus.IN_PROGRESS, statusChangedAt: expect.any(Date) } }));
    expect(tx.medicalRecord.create).toHaveBeenCalledTimes(1);
    expect(tx.medicalRecord.create).toHaveBeenCalledWith({
      data: { hospitalId: actor.hospitalId, appointmentId: 'appointment-1', createdByDoctorId: 'doctor-1' },
      select: { id: true, hospitalId: true, appointmentId: true, createdByDoctorId: true, createdAt: true },
    });
  });

  it('rejects an unassigned Doctor before changing appointment status or creating a record', async () => {
    const { service, tx } = harness();
    tx.doctor.findFirst.mockResolvedValueOnce(null);
    await expect(service.startEncounter(actor, 'appointment-1', '127.0.0.1', 'request-id')).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.appointment.update).not.toHaveBeenCalled();
    expect(tx.medicalRecord.create).not.toHaveBeenCalled();
  });

  it('returns the existing record for an in-progress appointment without creating a duplicate', async () => {
    const { service, tx } = harness();
    tx.appointment.findFirst.mockReset()
      .mockResolvedValueOnce({ id: 'appointment-1', doctorId: 'doctor-1', patientId: 'patient-1' })
      .mockResolvedValueOnce({ id: 'appointment-1', doctorId: 'doctor-1', patientId: 'patient-1', status: AppointmentStatus.IN_PROGRESS });
    tx.appointment.findFirstOrThrow.mockResolvedValueOnce({ id: 'appointment-1', doctorId: 'doctor-1', patientId: 'patient-1', status: AppointmentStatus.IN_PROGRESS });
    tx.medicalRecord.findFirst.mockResolvedValueOnce({ id: 'record-1', appointmentId: 'appointment-1' });
    await expect(service.startEncounter(actor, 'appointment-1', '127.0.0.1', 'request-id')).resolves.toMatchObject({ id: 'record-1' });
    expect(tx.medicalRecord.create).not.toHaveBeenCalled();
  });

  it('stores diagnosis and notes only as ciphertext and decrypts them only for the authorized response', async () => {
    const { service, tx } = harness();
    tx.medicalRecord.findFirst.mockResolvedValueOnce({
      id: 'record-1',
      appointment: { id: 'appointment-1', doctorId: 'doctor-1', patientId: 'patient-1', status: AppointmentStatus.IN_PROGRESS },
    });
    const ciphertext = new Uint8Array([1, 2, 3, 4]);
    tx.$queryRaw.mockResolvedValueOnce([{ ciphertext }]).mockResolvedValueOnce([{ label: 'payload', payload: '{"text":"Private clinical note"}' }]);
    const result = await service.appendEntry(actor, 'record-1', {
      entryType: MedicalEntryType.GENERAL_NOTE,
      payload: { text: 'Private clinical note' },
    }, '127.0.0.1', 'request-id') as { payload: { text: string } };
    expect(result.payload.text).toBe('Private clinical note');
    const stored = tx.medicalRecordEntry.create.mock.calls[0][0].data;
    expect(stored.payloadCiphertext).toEqual(ciphertext);
    expect(Buffer.from(stored.payloadCiphertext).toString('utf8')).not.toContain('Private clinical note');
    expect(stored.encryptionKeyVersion).toBe(1);
  });
});
