import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { AuthenticatedActor } from '../../common/auth-types';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class PatientsService {
  constructor(private readonly prisma: PrismaService) {}

  async clinicalProfile(actor: AuthenticatedActor, patientId: string) {
    if (actor.role !== UserRole.DOCTOR) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only Doctors may read clinical patient profiles' });
    const doctor = await this.prisma.doctor.findFirst({ where: { hospitalId: actor.hospitalId, userId: actor.userId, isActive: true }, select: { id: true } });
    if (!doctor) throw new NotFoundException({ code: 'PATIENT_NOT_FOUND', message: 'Patient was not found' });
    const patient = await this.prisma.patient.findFirst({
      where: {
        id: patientId,
        hospitalId: actor.hospitalId,
        deletedAt: null,
        user: { role: UserRole.PATIENT, isActive: true, deletedAt: null },
        appointments: { some: { hospitalId: actor.hospitalId, doctorId: doctor.id, deletedAt: null } },
      },
      select: {
        id: true,
        dateOfBirth: true,
        sexForReferenceRange: true,
        createdAt: true,
        user: { select: { firstName: true, lastName: true, email: true, phone: true } },
      },
    });
    if (!patient) throw new NotFoundException({ code: 'PATIENT_NOT_FOUND', message: 'Patient was not found' });
    return patient;
  }

  async search(actor: AuthenticatedActor, patientId?: string, email?: string): Promise<{ id: string; name: string }> {
    if (actor.role !== UserRole.RECEPTIONIST) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only Receptionists may search patients' });
    const hasId = !!patientId?.trim();
    const hasEmail = !!email?.trim();
    if (hasId === hasEmail) throw new BadRequestException({ code: 'EXACT_SEARCH_REQUIRED', message: 'Provide exactly one of patientId or email' });
    let patient;
    if (hasId) {
      const id = patientId!.trim();
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
        throw new BadRequestException({ code: 'INVALID_PATIENT_ID', message: 'Patient ID must be an exact UUID' });
      }
      patient = await this.prisma.patient.findFirst({
        where: { id, hospitalId: actor.hospitalId, deletedAt: null },
        include: { user: { select: { firstName: true, lastName: true, deletedAt: true, isActive: true } } },
      });
    } else {
      const normalized = email!.trim().toLowerCase();
      patient = await this.prisma.patient.findFirst({
        where: { hospitalId: actor.hospitalId, deletedAt: null, user: { emailNormalized: normalized, deletedAt: null, isActive: true } },
        include: { user: { select: { firstName: true, lastName: true, deletedAt: true, isActive: true } } },
      });
    }
    if (!patient || patient.user.deletedAt || !patient.user.isActive) throw new NotFoundException({ code: 'PATIENT_NOT_FOUND', message: 'Patient was not found' });
    return { id: patient.id, name: `${patient.user.firstName} ${patient.user.lastName}`.trim() };
  }

  async me(actor: AuthenticatedActor): Promise<{
    id: string;
    dateOfBirth: Date | null;
    sexForReferenceRange: string | null;
    createdAt: Date;
    updatedAt: Date;
  }> {
    if (actor.role !== UserRole.PATIENT) {
      throw new NotFoundException({ code: 'PATIENT_PROFILE_NOT_FOUND', message: 'Patient profile was not found' });
    }

    const patient = await this.prisma.patient.findFirst({
      where: {
        hospitalId: actor.hospitalId,
        userId: actor.userId,
        deletedAt: null,
        user: {
          role: UserRole.PATIENT,
          isActive: true,
          deletedAt: null,
          emailVerifiedAt: { not: null },
        },
      },
      select: {
        id: true,
        dateOfBirth: true,
        sexForReferenceRange: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!patient) {
      throw new NotFoundException({ code: 'PATIENT_PROFILE_NOT_FOUND', message: 'Patient profile was not found' });
    }

    return patient;
  }
}
