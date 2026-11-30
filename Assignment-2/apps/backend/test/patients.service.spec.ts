import { NotFoundException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { PatientsService } from '../src/modules/patients/patients.service';

describe('PatientsService canonical identity', () => {
  const actor = {
    userId: 'patient-user',
    hospitalId: 'hospital-a',
    role: UserRole.PATIENT,
  } as never;

  it('returns only the actor linked Patient profile', async () => {
    const profile = {
      id: 'patient-a',
      dateOfBirth: new Date('1990-01-01'),
      sexForReferenceRange: 'FEMALE',
      createdAt: new Date('2026-01-01'),
      updatedAt: new Date('2026-01-02'),
    };
    const prisma = { patient: { findFirst: jest.fn().mockResolvedValue(profile) } };
    const service = new PatientsService(prisma as never);

    await expect(service.me(actor)).resolves.toEqual(profile);
    expect(prisma.patient.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        hospitalId: 'hospital-a',
        userId: 'patient-user',
        deletedAt: null,
      }),
    }));
  });

  it('rejects inactive, missing or cross-hospital relationships', async () => {
    const prisma = { patient: { findFirst: jest.fn().mockResolvedValue(null) } };
    const service = new PatientsService(prisma as never);

    await expect(service.me(actor)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects non-Patient actors before querying', async () => {
    const prisma = { patient: { findFirst: jest.fn() } };
    const service = new PatientsService(prisma as never);
    const nurse = {
      userId: 'nurse-user',
      hospitalId: 'hospital-a',
      role: UserRole.NURSE,
    };

    await expect(service.me(nurse as never)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.patient.findFirst).not.toHaveBeenCalled();
  });
});
