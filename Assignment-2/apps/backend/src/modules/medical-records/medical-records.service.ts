import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppointmentStatus, MedicalEntryType, Prisma, UserRole } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { AuthenticatedActor } from '../../common/auth-types';
import { TenantAccessService } from '../../common/tenant-access.service';
import { TenantContextService } from '../../common/tenant-context.service';
import { PrismaService } from '../prisma/prisma.service';
import { AmendClinicalEntryDto, AppendClinicalEntryDto } from './medical-records.dto';
import { CLINICAL_OBJECT_STORAGE, ClinicalObjectStorage } from './clinical-object-storage';
import { ClinicalVitals, validateClinicalPayload, validateVitals } from './clinical-entry.validation';
import { validateClinicalFile } from './clinical-file.validation';

type ClinicalTransaction = Prisma.TransactionClient;
type EncryptedValue = { label: string; ciphertext: Uint8Array };

function clinicalVitals(entry: {
  systolicMmHg: Prisma.Decimal | null; diastolicMmHg: Prisma.Decimal | null; pulseBpm: number | null;
  temperatureC: Prisma.Decimal | null; spo2Percent: Prisma.Decimal | null; heightCm: Prisma.Decimal | null;
  weightKg: Prisma.Decimal | null; bmi: Prisma.Decimal | null;
}): Record<string, unknown> {
  return Object.fromEntries(Object.entries({
    systolicMmHg: entry.systolicMmHg === null ? undefined : Number(entry.systolicMmHg),
    diastolicMmHg: entry.diastolicMmHg === null ? undefined : Number(entry.diastolicMmHg),
    pulseBpm: entry.pulseBpm ?? undefined,
    temperatureC: entry.temperatureC === null ? undefined : Number(entry.temperatureC),
    spo2Percent: entry.spo2Percent === null ? undefined : Number(entry.spo2Percent),
    heightCm: entry.heightCm === null ? undefined : Number(entry.heightCm),
    weightKg: entry.weightKg === null ? undefined : Number(entry.weightKg),
    bmi: entry.bmi === null ? undefined : Number(entry.bmi),
  }).filter(([, value]) => value !== undefined));
}

@Injectable()
export class MedicalRecordsService {
  private readonly logger = new Logger(MedicalRecordsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantAccess: TenantAccessService,
    private readonly tenantContext: TenantContextService,
    private readonly config: ConfigService,
    @Inject(CLINICAL_OBJECT_STORAGE) private readonly storage: ClinicalObjectStorage,
  ) {}

  async startEncounter(actor: AuthenticatedActor, appointmentId: string, ip: string, requestId: string): Promise<unknown> {
    this.assertDoctorRole(actor);
    const hospitalId = actor.hospitalId;
    return this.tenantContext.runAsHospital(actor, hospitalId, ip, requestId, async () => {
      try {
        return await this.prisma.withWriteContext(
          { userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId, role: actor.role, clientIp: ip, requestId },
          async (tx) => {
            const before = await tx.appointment.findFirst({
              where: { id: appointmentId, deletedAt: null },
              select: { id: true, doctorId: true, patientId: true },
            });
            if (!before) throw new NotFoundException({ code: 'APPOINTMENT_NOT_FOUND', message: 'Appointment was not found' });
            await tx.$queryRaw`WITH locked AS MATERIALIZED (SELECT "medcore_lock_appointment_scope"(${hospitalId}::uuid, ARRAY[${before.doctorId}::uuid], ${before.patientId}::uuid, ${appointmentId}::uuid)) SELECT true AS locked`;
            const appointment = await tx.appointment.findFirstOrThrow({
              where: { id: appointmentId, deletedAt: null },
              select: { id: true, doctorId: true, patientId: true, status: true },
            });
            const doctor = await tx.doctor.findFirst({
              where: { id: appointment.doctorId, userId: actor.userId, isActive: true, deletedAt: null },
              select: { id: true },
            });
            if (!doctor) throw new ForbiddenException({ code: 'ASSIGNED_DOCTOR_REQUIRED', message: 'Only the assigned active Doctor may start this encounter' });
            if (appointment.status !== AppointmentStatus.CONFIRMED && appointment.status !== AppointmentStatus.IN_PROGRESS) {
              throw new ConflictException({ code: 'INVALID_ENCOUNTER_START', message: 'Only a confirmed or in-progress appointment can start an encounter' });
            }
            if (appointment.status === AppointmentStatus.CONFIRMED) {
              await tx.appointment.update({
                where: { id: appointmentId },
                data: { status: AppointmentStatus.IN_PROGRESS, statusChangedAt: new Date() },
              });
            }
            const existingRecord = await tx.medicalRecord.findFirst({
              where: { appointmentId },
              select: { id: true, hospitalId: true, appointmentId: true, createdByDoctorId: true, createdAt: true },
            });
            if (existingRecord) {
              return existingRecord;
            }
            return this.createForStartedAppointment(tx, { hospitalId, appointmentId, doctorId: doctor.id });
          },
        );
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new ConflictException({ code: 'MEDICAL_RECORD_EXISTS', message: 'This appointment already has a medical record' });
        }
        throw error;
      }
    });
  }

  async createForStartedAppointment(
    tx: ClinicalTransaction,
    input: { hospitalId: string; appointmentId: string; doctorId: string },
  ): Promise<unknown> {
    return tx.medicalRecord.create({
      data: { hospitalId: input.hospitalId, appointmentId: input.appointmentId, createdByDoctorId: input.doctorId },
      select: { id: true, hospitalId: true, appointmentId: true, createdByDoctorId: true, createdAt: true },
    });
  }

  async appendEntry(actor: AuthenticatedActor, recordId: string, dto: AppendClinicalEntryDto, ip: string, requestId: string): Promise<unknown> {
    if (actor.role !== UserRole.DOCTOR && actor.role !== UserRole.NURSE) {
      throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only a Doctor or Nurse may append a clinical entry' });
    }
    const hospitalId = actor.hospitalId;
    try {
      return await this.tenantContext.runAsHospital(actor, hospitalId, ip, requestId, () =>
        this.prisma.withWriteContext(
          { userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId, role: actor.role, clientIp: ip, requestId },
          async (tx) => {
            const record = await tx.medicalRecord.findFirst({
              where: { id: recordId },
              include: { appointment: { select: { id: true, doctorId: true, patientId: true, status: true } } },
            });
            if (!record) throw new NotFoundException({ code: 'MEDICAL_RECORD_NOT_FOUND', message: 'Medical record was not found' });
            if (actor.role === UserRole.DOCTOR) {
              await this.assertAssignedDoctor(tx, actor, record.appointment.doctorId);
            } else {
              if (dto.entryType !== MedicalEntryType.VITALS) {
                throw new ForbiddenException({ code: 'NURSE_VITALS_ONLY', message: 'Nurses may create VITALS entries only' });
              }
              const assignment = await tx.nursePatientAssignment.findFirst({
                where: { hospitalId, nurseUserId: actor.userId, patientId: record.appointment.patientId, endedAt: null },
              });
              if (!assignment) throw new ForbiddenException({ code: 'NURSE_ASSIGNMENT_REQUIRED', message: 'The patient is not actively assigned to this Nurse' });
            }
            if (record.appointment.status !== AppointmentStatus.IN_PROGRESS) {
              throw new ConflictException({ code: 'ENCOUNTER_NOT_IN_PROGRESS', message: 'Clinical entries may only be appended to an in-progress encounter' });
            }
            const data = this.entryData(dto);
            const payloadCiphertext = data.payload
              ? await this.encrypt(tx, JSON.stringify(data.payload))
              : null;
            const entry = await tx.medicalRecordEntry.create({
              data: {
                hospitalId,
                medicalRecordId: record.id,
                authoredByUserId: actor.userId,
                entryType: dto.entryType,
                capturedAt: new Date(),
                payloadCiphertext: payloadCiphertext ?? undefined,
                encryptionKeyVersion: payloadCiphertext ? this.keyVersion() : null,
                systolicMmHg: data.vitals?.systolicMmHg,
                diastolicMmHg: data.vitals?.diastolicMmHg,
                pulseBpm: data.vitals?.pulseBpm,
                temperatureC: data.vitals?.temperatureC,
                spo2Percent: data.vitals?.spo2Percent,
                heightCm: data.vitals?.heightCm,
                weightKg: data.vitals?.weightKg,
              },
            });
            return this.presentEntry(tx, entry);
          },
        ),
      );
    } catch (error) {
      const code = error instanceof Prisma.PrismaClientKnownRequestError
        ? `${error.code}:${String((error.meta as Record<string, unknown> | undefined)?.code ?? '')}`
        : error instanceof Error ? error.name : 'unknown';
      this.logger.error(`Clinical entry append failed (${code})`);
      throw error;
    }
  }

  async amendEntry(actor: AuthenticatedActor, recordId: string, entryId: string, dto: AmendClinicalEntryDto, ip: string, requestId: string): Promise<unknown> {
    if (actor.role !== UserRole.DOCTOR && actor.role !== UserRole.NURSE) {
      throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only a Doctor or Nurse may amend a clinical entry' });
    }
    if (!/^[A-Za-z][A-Za-z0-9_]{0,80}$/.test(dto.targetFieldPath) || !dto.reason?.trim() || dto.reason.length > 2000) {
      throw new ConflictException({ code: 'INVALID_AMENDMENT', message: 'A supported field name and non-empty correction reason are required' });
    }
    const hospitalId = actor.hospitalId;
    return this.tenantContext.runAsHospital(actor, hospitalId, ip, requestId, () =>
      this.prisma.withWriteContext(
        { userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId, role: actor.role, clientIp: ip, requestId },
        async (tx) => {
          await tx.$queryRaw`SELECT "id" FROM "MedicalRecordEntry" WHERE "hospitalId" = ${hospitalId}::uuid AND "id" = ${entryId}::uuid FOR UPDATE`;
          const entry = await tx.medicalRecordEntry.findFirst({
            where: { id: entryId, medicalRecordId: recordId },
            include: {
              medicalRecord: { include: { appointment: { select: { doctorId: true } } } },
              amendments: { orderBy: { createdAt: 'asc' } },
            },
          });
          if (!entry) throw new NotFoundException({ code: 'MEDICAL_ENTRY_NOT_FOUND', message: 'Clinical entry was not found' });
          const assigned = await tx.doctor.findFirst({
            where: { id: entry.medicalRecord.appointment.doctorId, userId: actor.userId, isActive: true },
            select: { id: true },
          });
          if (!assigned && entry.authoredByUserId !== actor.userId) {
            throw new ForbiddenException({ code: 'CLINICAL_SCOPE_DENIED', message: 'Only the original author or assigned Doctor may amend this entry' });
          }
          const original = await this.entryPayload(tx, entry);
          const amendmentValues = await this.decryptValues(tx, entry.amendments.map((amendment) => ({
            label: amendment.id,
            ciphertext: amendment.correctedValueCiphertext,
          })));
          const effective = { ...original };
          for (const amendment of entry.amendments) effective[amendment.targetFieldPath] = amendmentValues.get(amendment.id);
          const currentValue = effective[dto.targetFieldPath];
          if (!(dto.targetFieldPath in effective) || currentValue === undefined || dto.correctedValue === undefined) {
            throw new ConflictException({ code: 'INVALID_AMENDMENT', message: 'The target field must exist in the original clinical entry' });
          }
          const correctedPayload = { ...effective, [dto.targetFieldPath]: dto.correctedValue };
          if (entry.entryType === MedicalEntryType.VITALS) {
            if (dto.targetFieldPath === 'bmi') throw new ConflictException({ code: 'INVALID_AMENDMENT', message: 'BMI is derived from height and weight and cannot be amended directly' });
            const correctedVitals = { ...correctedPayload };
            Reflect.deleteProperty(correctedVitals, 'bmi');
            validateVitals(correctedVitals);
          } else {
            validateClinicalPayload(entry.entryType, correctedPayload);
          }
          const correctedJson = JSON.stringify(dto.correctedValue);
          if (!correctedJson || correctedJson.length > 5000) {
            throw new ConflictException({ code: 'INVALID_AMENDMENT', message: 'Corrected value is too large or cannot be represented as JSON' });
          }
          const previousValueCiphertext = await this.encrypt(tx, JSON.stringify(currentValue));
          const correctedValueCiphertext = await this.encrypt(tx, correctedJson);
          const reasonCiphertext = await this.encrypt(tx, dto.reason.trim());
          const previousBytes = new Uint8Array(new ArrayBuffer(previousValueCiphertext.length));
          previousBytes.set(previousValueCiphertext);
          const correctedBytes = new Uint8Array(new ArrayBuffer(correctedValueCiphertext.length));
          correctedBytes.set(correctedValueCiphertext);
          const reasonBytes = new Uint8Array(new ArrayBuffer(reasonCiphertext.length));
          reasonBytes.set(reasonCiphertext);
          const sequence = Math.max(0, ...entry.amendments
            .filter((amendment) => amendment.targetFieldPath === dto.targetFieldPath)
            .map((amendment) => amendment.sequence)) + 1;
          const amendment = await tx.medicalRecordAmendment.create({
            data: {
              hospitalId,
              entryId,
              createdByUserId: actor.userId,
              targetFieldPath: dto.targetFieldPath,
              sequence,
              previousValueCiphertext: previousBytes,
              correctedValueCiphertext: correctedBytes,
              reasonCiphertext: reasonBytes,
              encryptionKeyVersion: this.keyVersion(),
            },
          });
          return { id: amendment.id, entryId, targetFieldPath: amendment.targetFieldPath, sequence, createdAt: amendment.createdAt };
        },
      ),
    );
  }

  async getRecordByAppointmentId(
    actor: AuthenticatedActor,
    appointmentId: string,
    ip: string,
    requestId: string,
  ): Promise<unknown> {
    const hospitalId = this.tenantAccess.resolveHospitalId(actor);
    if (actor.role !== UserRole.DOCTOR && actor.role !== UserRole.NURSE && actor.role !== UserRole.PATIENT) {
      throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'This role cannot read medical records' });
    }
    return this.tenantContext.runAsHospital(actor, hospitalId, ip, requestId, () =>
      this.prisma.withWriteContext(
        { userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId, role: actor.role, clientIp: ip, requestId },
        async (tx) => {
          const record = await tx.medicalRecord.findFirst({
            where: { appointmentId },
            include: {
              appointment: { select: { id: true, patientId: true, doctorId: true, startAt: true, status: true } },
              entries: { orderBy: { capturedAt: 'asc' }, include: { amendments: { orderBy: { createdAt: 'asc' } } } },
              attachments: { orderBy: { createdAt: 'asc' }, select: { id: true, originalFileName: true, mimeType: true, byteSize: true, sha256Hex: true, createdAt: true } },
            },
          });
          if (!record) {
            throw new NotFoundException({ code: 'MEDICAL_RECORD_NOT_FOUND', message: 'Medical record was not found for this appointment' });
          }
          if (actor.role === UserRole.PATIENT) {
            const patient = await tx.patient.findFirst({ where: { userId: actor.userId, deletedAt: null }, select: { id: true } });
            if (!patient || record.appointment.patientId !== patient.id) {
              throw new NotFoundException({ code: 'MEDICAL_RECORD_NOT_FOUND', message: 'Medical record was not found' });
            }
          } else if (actor.role === UserRole.DOCTOR) {
            await this.assertDoctorPatientScope(tx, actor, record.appointment.patientId);
          } else if (actor.role === UserRole.NURSE) {
            const assignment = await tx.nursePatientAssignment.findFirst({
              where: { hospitalId, nurseUserId: actor.userId, patientId: record.appointment.patientId, endedAt: null },
              select: { id: true },
            });
            if (!assignment) {
              throw new ForbiddenException({ code: 'NURSE_ASSIGNMENT_REQUIRED', message: 'The patient is not actively assigned to this Nurse' });
            }
          }
          return this.presentRecord(tx, record);
        },
      ),
    );
  }

  async listMyPatientRecords(
    actor: AuthenticatedActor,
    page: number,
    pageSize: number,
    ip: string,
    requestId: string,
  ): Promise<unknown> {
    if (actor.role !== UserRole.PATIENT) {
      throw new ForbiddenException({ code: 'PATIENT_ONLY', message: 'Only patients can access their personal medical records via this endpoint' });
    }
    const patient = await this.prisma.patient.findFirst({
      where: { userId: actor.userId, deletedAt: null },
      select: { id: true },
    });
    if (!patient) {
      throw new NotFoundException({ code: 'PATIENT_PROFILE_NOT_FOUND', message: 'Patient profile not found' });
    }
    return this.listPatientRecords(actor, patient.id, page, pageSize, ip, requestId);
  }

  async listPatientRecords(
    actor: AuthenticatedActor,
    patientId: string,
    page: number,
    pageSize: number,
    ip: string,
    requestId: string,
  ): Promise<unknown> {
    const hospitalId = this.tenantAccess.resolveHospitalId(actor);
    if (actor.role !== UserRole.DOCTOR && actor.role !== UserRole.NURSE && actor.role !== UserRole.PATIENT) {
      throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'This role cannot read medical records' });
    }
    return this.tenantContext.runAsHospital(actor, hospitalId, ip, requestId, () =>
      this.prisma.withWriteContext(
        { userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId, role: actor.role, clientIp: ip, requestId },
        async (tx) => {
          const patient = await tx.patient.findFirst({ where: { id: patientId, deletedAt: null }, select: { id: true, userId: true } });
          if (!patient) throw new NotFoundException({ code: 'PATIENT_NOT_FOUND', message: 'Patient was not found' });
          if (actor.role === UserRole.PATIENT && patient.userId !== actor.userId) {
            throw new NotFoundException({ code: 'PATIENT_RECORDS_NOT_FOUND', message: 'Medical records were not found' });
          }
          if (actor.role === UserRole.DOCTOR) await this.assertDoctorPatientScope(tx, actor, patient.id);
          if (actor.role === UserRole.NURSE) {
            const assignment = await tx.nursePatientAssignment.findFirst({
              where: { hospitalId, nurseUserId: actor.userId, patientId: patient.id, endedAt: null },
              select: { id: true },
            });
            if (!assignment) throw new ForbiddenException({ code: 'NURSE_ASSIGNMENT_REQUIRED', message: 'The patient is not actively assigned to this Nurse' });
          }
          const where: Prisma.MedicalRecordWhereInput = { appointment: { patientId: patient.id } };
          const [total, records] = await Promise.all([
            tx.medicalRecord.count({ where }),
            tx.medicalRecord.findMany({
              where,
              orderBy: { createdAt: 'desc' },
              skip: (page - 1) * pageSize,
              take: pageSize,
              include: {
                appointment: { select: { id: true, patientId: true, doctorId: true, startAt: true, status: true } },
                entries: { orderBy: { capturedAt: 'asc' }, include: { amendments: { orderBy: { createdAt: 'asc' } } } },
                attachments: { orderBy: { createdAt: 'asc' }, select: { id: true, originalFileName: true, mimeType: true, byteSize: true, sha256Hex: true, createdAt: true } },
              },
            }),
          ]);
          const items = await Promise.all(records.map((record) => this.presentRecord(tx, record)));
          return { items, page, pageSize, total, totalPages: Math.ceil(total / pageSize) };
        },
      ),
    );
  }

  async uploadAttachment(
    actor: AuthenticatedActor,
    recordId: string,
    file: Express.Multer.File | undefined,
    ip: string,
    requestId: string,
  ): Promise<unknown> {
    this.assertDoctorRole(actor);
    if (!file) throw new ConflictException({ code: 'ATTACHMENT_REQUIRED', message: 'A scanned document or image file is required' });
    const validated = validateClinicalFile(file);
    const hospitalId = actor.hospitalId;
    return this.tenantContext.runAsHospital(actor, hospitalId, ip, requestId, async () => {
      const record = await this.prisma.medicalRecord.findFirst({
        where: { id: recordId },
        include: { appointment: { select: { doctorId: true, status: true } } },
      });
      if (!record) throw new NotFoundException({ code: 'MEDICAL_RECORD_NOT_FOUND', message: 'Medical record was not found' });
      await this.assertAssignedDoctorOutsideTransaction(actor, record.appointment.doctorId);
      if (record.appointment.status !== AppointmentStatus.IN_PROGRESS) {
        throw new ConflictException({ code: 'ENCOUNTER_NOT_IN_PROGRESS', message: 'Attachments may only be added to an in-progress encounter' });
      }
      const storageKey = `${hospitalId}/medical-records/${recordId}/${randomUUID()}${validated.extension}`;
      await this.putObject(storageKey, file.buffer, validated.mimeType);
      try {
        const attachment = await this.prisma.withWriteContext(
          { userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId, role: actor.role, clientIp: ip, requestId },
          (tx) => tx.medicalRecordAttachment.create({
            data: {
              hospitalId,
              medicalRecordId: recordId,
              uploadedByUserId: actor.userId,
              storageKey,
              originalFileName: validated.originalFileName,
              mimeType: validated.mimeType,
              byteSize: BigInt(validated.byteSize),
              sha256Hex: validated.sha256Hex,
            },
            select: { id: true, medicalRecordId: true, originalFileName: true, mimeType: true, byteSize: true, sha256Hex: true, createdAt: true },
          }),
        );
        return { ...attachment, byteSize: Number(attachment.byteSize) };
      } catch (error) {
        try {
          await this.storage.remove(storageKey);
        } catch {
          this.logger.error('Failed to remove unattached private clinical object after metadata failure');
        }
        throw error;
      }
    });
  }

  async downloadAttachment(actor: AuthenticatedActor, recordId: string, attachmentId: string, ip: string, requestId: string): Promise<{
    stream: Readable;
    attachment: { id: string; originalFileName: string; mimeType: string; byteSize: number; sha256Hex: string };
  }> {
    const hospitalId = this.tenantAccess.resolveHospitalId(actor);
    if (actor.role !== UserRole.DOCTOR && actor.role !== UserRole.NURSE && actor.role !== UserRole.PATIENT) {
      throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'This role cannot access clinical attachments' });
    }
    return this.tenantContext.runAsHospital(actor, hospitalId, ip, requestId, async () => {
      const attachment = await this.prisma.medicalRecordAttachment.findFirst({
        where: { id: attachmentId, medicalRecordId: recordId },
        include: { medicalRecord: { include: { appointment: { select: { patientId: true, doctorId: true, patient: { select: { userId: true } } } } } } },
      });
      if (!attachment) throw new NotFoundException({ code: 'ATTACHMENT_NOT_FOUND', message: 'Attachment was not found' });
      const patient = attachment.medicalRecord.appointment.patient;
      if (actor.role === UserRole.PATIENT && patient.userId !== actor.userId) {
        throw new NotFoundException({ code: 'ATTACHMENT_NOT_FOUND', message: 'Attachment was not found' });
      }
      if (actor.role === UserRole.DOCTOR) await this.assertDoctorPatientScopeOutsideTransaction(actor, attachment.medicalRecord.appointment.patientId);
      if (actor.role === UserRole.NURSE) {
        const assignment = await this.prisma.nursePatientAssignment.findFirst({
          where: { hospitalId, nurseUserId: actor.userId, patientId: attachment.medicalRecord.appointment.patientId, endedAt: null },
          select: { id: true },
        });
        if (!assignment) {
          throw new ForbiddenException({ code: 'NURSE_ASSIGNMENT_REQUIRED', message: 'The patient is not actively assigned to this Nurse' });
        }
      }
      let stream: Readable;
      try {
        stream = await this.storage.get(attachment.storageKey);
      } catch {
        throw new ServiceUnavailableException({ code: 'OBJECT_STORAGE_READ_FAILED', message: 'Private attachment storage is temporarily unavailable' });
      }
      return {
        stream,
        attachment: {
          id: attachment.id,
          originalFileName: attachment.originalFileName,
          mimeType: attachment.mimeType,
          byteSize: Number(attachment.byteSize),
          sha256Hex: attachment.sha256Hex,
        },
      };
    });
  }

  private entryData(dto: AppendClinicalEntryDto): { payload?: Record<string, unknown>; vitals?: ClinicalVitals } {
    if (dto.entryType === MedicalEntryType.VITALS) {
      if (dto.payload !== undefined || dto.vitals === undefined) {
        throw new ConflictException({ code: 'INVALID_CLINICAL_PAYLOAD', message: 'VITALS entries require vitals and do not accept a clinical payload' });
      }
      return { vitals: validateVitals(dto.vitals) };
    }
    if (dto.vitals !== undefined || dto.payload === undefined) {
      throw new ConflictException({ code: 'INVALID_CLINICAL_PAYLOAD', message: 'This entry type requires a payload and does not accept vital measurements' });
    }
    return { payload: validateClinicalPayload(dto.entryType, dto.payload) };
  }

  private async presentRecord(tx: ClinicalTransaction, record: {
    id: string; hospitalId: string; appointmentId: string; createdByDoctorId: string; createdAt: Date;
    appointment: { id: string; patientId: string; doctorId: string; startAt: Date; status: AppointmentStatus };
    entries: Array<{
      id: string; entryType: MedicalEntryType; authoredByUserId: string; capturedAt: Date; payloadCiphertext: Uint8Array | null;
      encryptionKeyVersion: number | null; systolicMmHg: Prisma.Decimal | null; diastolicMmHg: Prisma.Decimal | null;
      pulseBpm: number | null; temperatureC: Prisma.Decimal | null; spo2Percent: Prisma.Decimal | null;
      heightCm: Prisma.Decimal | null; weightKg: Prisma.Decimal | null; bmi: Prisma.Decimal | null;
      amendments: Array<{ id: string; createdByUserId: string; targetFieldPath: string; sequence: number; previousValueCiphertext: Uint8Array; correctedValueCiphertext: Uint8Array; reasonCiphertext: Uint8Array; createdAt: Date }>;
    }>;
    attachments: Array<{ id: string; originalFileName: string; mimeType: string; byteSize: bigint; sha256Hex: string; createdAt: Date }>;
  }): Promise<unknown> {
    const encrypted: EncryptedValue[] = [];
    for (const entry of record.entries) {
      if (entry.payloadCiphertext) encrypted.push({ label: `${entry.id}:payload`, ciphertext: entry.payloadCiphertext });
      for (const amendment of entry.amendments) {
        encrypted.push(
          { label: `${amendment.id}:previous`, ciphertext: amendment.previousValueCiphertext },
          { label: `${amendment.id}:corrected`, ciphertext: amendment.correctedValueCiphertext },
          { label: `${amendment.id}:reason`, ciphertext: amendment.reasonCiphertext },
        );
      }
    }
    const decrypted = encrypted.length ? await this.decryptValues(tx, encrypted) : new Map<string, unknown>();
    const entries = record.entries.map((entry) => {
      const vitals = entry.entryType === MedicalEntryType.VITALS ? clinicalVitals(entry) : undefined;
      const payload = entry.payloadCiphertext ? decrypted.get(`${entry.id}:payload`) : vitals;
      const amendments = entry.amendments.map((amendment) => ({
        id: amendment.id,
        createdByUserId: amendment.createdByUserId,
        targetFieldPath: amendment.targetFieldPath,
        sequence: amendment.sequence,
        previousValue: decrypted.get(`${amendment.id}:previous`),
        correctedValue: decrypted.get(`${amendment.id}:corrected`),
        reason: decrypted.get(`${amendment.id}:reason`),
        createdAt: amendment.createdAt,
      }));
      const currentPayload = payload && typeof payload === 'object' && !Array.isArray(payload)
        ? { ...(payload as Record<string, unknown>) }
        : payload;
      if (currentPayload && typeof currentPayload === 'object') {
        for (const amendment of amendments) (currentPayload as Record<string, unknown>)[amendment.targetFieldPath] = amendment.correctedValue;
        if (entry.entryType === MedicalEntryType.VITALS) {
          const values = currentPayload as Record<string, unknown>;
          if (typeof values.heightCm === 'number' && typeof values.weightKg === 'number') {
            values.bmi = Math.round(values.weightKg / ((values.heightCm / 100) ** 2) * 100) / 100;
          } else {
            delete values.bmi;
          }
        }
      }
      return {
        id: entry.id,
        entryType: entry.entryType,
        authoredByUserId: entry.authoredByUserId,
        capturedAt: entry.capturedAt,
        payload,
        currentPayload,
        amendments,
      };
    });
    return {
      id: record.id,
      hospitalId: record.hospitalId,
      appointmentId: record.appointmentId,
      patientId: record.appointment.patientId,
      doctorId: record.appointment.doctorId,
      appointmentStartAt: record.appointment.startAt,
      appointmentStatus: record.appointment.status,
      createdByDoctorId: record.createdByDoctorId,
      createdAt: record.createdAt,
      entries,
      attachments: record.attachments.map((attachment) => ({ ...attachment, byteSize: Number(attachment.byteSize) })),
    };
  }

  private async presentEntry(tx: ClinicalTransaction, entry: {
    id: string; medicalRecordId: string; authoredByUserId: string; entryType: MedicalEntryType; capturedAt: Date;
    payloadCiphertext: Uint8Array | null; systolicMmHg: Prisma.Decimal | null; diastolicMmHg: Prisma.Decimal | null;
    pulseBpm: number | null; temperatureC: Prisma.Decimal | null; spo2Percent: Prisma.Decimal | null;
    heightCm: Prisma.Decimal | null; weightKg: Prisma.Decimal | null; bmi: Prisma.Decimal | null;
  }): Promise<unknown> {
    const payload = entry.payloadCiphertext
      ? (await this.decryptValues(tx, [{ label: 'payload', ciphertext: entry.payloadCiphertext }])).get('payload')
      : clinicalVitals(entry);
    return {
      id: entry.id,
      medicalRecordId: entry.medicalRecordId,
      authoredByUserId: entry.authoredByUserId,
      entryType: entry.entryType,
      capturedAt: entry.capturedAt,
      payload,
    };
  }

  private async entryPayload(tx: ClinicalTransaction, entry: {
    id: string; entryType: MedicalEntryType; payloadCiphertext: Uint8Array | null; systolicMmHg: Prisma.Decimal | null;
    diastolicMmHg: Prisma.Decimal | null; pulseBpm: number | null; temperatureC: Prisma.Decimal | null;
    spo2Percent: Prisma.Decimal | null; heightCm: Prisma.Decimal | null; weightKg: Prisma.Decimal | null; bmi: Prisma.Decimal | null;
  }): Promise<Record<string, unknown>> {
    if (entry.payloadCiphertext) {
      const payload = (await this.decryptValues(tx, [{ label: 'payload', ciphertext: entry.payloadCiphertext }])).get('payload');
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new ServiceUnavailableException({ code: 'CLINICAL_DATA_UNREADABLE', message: 'Clinical entry could not be decrypted' });
      }
      return payload as Record<string, unknown>;
    }
    return clinicalVitals(entry);
  }

  private async encrypt(tx: ClinicalTransaction, plaintext: string): Promise<Uint8Array<ArrayBuffer>> {
    const key = this.encryptionKey();
    const result = await tx.$queryRaw<Array<{ ciphertext: Uint8Array }>>`SELECT "medcore_encrypt_clinical"(${plaintext}, ${key}) AS "ciphertext"`;
    const ciphertext = result[0]?.ciphertext;
    if (!ciphertext || Buffer.from(ciphertext).length === 0) {
      throw new ServiceUnavailableException({ code: 'CLINICAL_ENCRYPTION_FAILED', message: 'Clinical data could not be encrypted' });
    }
    const bytes = new Uint8Array(new ArrayBuffer(ciphertext.byteLength));
    bytes.set(ciphertext);
    return bytes;
  }

  private async decryptValues(tx: ClinicalTransaction, values: EncryptedValue[]): Promise<Map<string, unknown>> {
    if (!values.length) return new Map();
    const key = this.encryptionKey();
    const rows = Prisma.join(values.map(({ label, ciphertext }) => Prisma.sql`(${label}::text, ${Buffer.from(ciphertext)}::bytea)`));
    const decrypted = await tx.$queryRaw<Array<{ label: string; payload: string }>>(
      Prisma.sql`WITH encrypted("label", "ciphertext") AS (VALUES ${rows})
        SELECT "label", "medcore_decrypt_clinical"("ciphertext", ${key}) AS "payload" FROM encrypted`,
    );
    return new Map(decrypted.map(({ label, payload }) => {
      try {
        return [label, JSON.parse(payload) as unknown];
      } catch {
        return [label, payload];
      }
    }));
  }

  private async assertAssignedDoctor(tx: ClinicalTransaction, actor: AuthenticatedActor, doctorId: string): Promise<void> {
    const doctor = await tx.doctor.findFirst({ where: { id: doctorId, userId: actor.userId, isActive: true, deletedAt: null }, select: { id: true } });
    if (!doctor) throw new ForbiddenException({ code: 'ASSIGNED_DOCTOR_REQUIRED', message: 'Only the assigned active Doctor may change this encounter' });
  }

  private async assertAssignedDoctorOutsideTransaction(actor: AuthenticatedActor, doctorId: string): Promise<void> {
    const doctor = await this.prisma.doctor.findFirst({ where: { id: doctorId, userId: actor.userId, isActive: true, deletedAt: null }, select: { id: true } });
    if (!doctor) throw new ForbiddenException({ code: 'ASSIGNED_DOCTOR_REQUIRED', message: 'Only the assigned active Doctor may change this encounter' });
  }

  private async assertDoctorPatientScope(tx: ClinicalTransaction, actor: AuthenticatedActor, patientId: string): Promise<void> {
    const appointment = await tx.appointment.findFirst({
      where: { patientId, doctor: { userId: actor.userId, isActive: true, deletedAt: null } },
      select: { id: true },
    });
    if (!appointment) throw new NotFoundException({ code: 'PATIENT_RECORDS_NOT_FOUND', message: 'Medical records were not found' });
  }

  private async assertDoctorPatientScopeOutsideTransaction(actor: AuthenticatedActor, patientId: string): Promise<void> {
    const appointment = await this.prisma.appointment.findFirst({
      where: { patientId, doctor: { userId: actor.userId, isActive: true, deletedAt: null } },
      select: { id: true },
    });
    if (!appointment) throw new NotFoundException({ code: 'PATIENT_RECORDS_NOT_FOUND', message: 'Medical records were not found' });
  }

  private assertDoctorRole(actor: AuthenticatedActor): void {
    if (actor.role !== UserRole.DOCTOR) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only a Doctor may create or append to a medical record' });
  }

  private encryptionKey(): string {
    const key = this.config.get<string>('CLINICAL_ENCRYPTION_KEY');
    if (!key || Buffer.byteLength(key, 'utf8') < 32) {
      throw new ServiceUnavailableException({ code: 'CLINICAL_ENCRYPTION_NOT_CONFIGURED', message: 'Clinical encryption is not configured; clinical writes and reads are disabled' });
    }
    return key;
  }

  private keyVersion(): number {
    const version = Number(this.config.get<string>('CLINICAL_ENCRYPTION_KEY_VERSION') ?? '1');
    if (!Number.isSafeInteger(version) || version < 1) {
      throw new ServiceUnavailableException({ code: 'CLINICAL_ENCRYPTION_NOT_CONFIGURED', message: 'Clinical encryption key version is invalid' });
    }
    return version;
  }

  private async putObject(key: string, buffer: Buffer, mimeType: string): Promise<void> {
    try {
      await this.storage.put(key, buffer, mimeType);
    } catch {
      throw new ServiceUnavailableException({ code: 'OBJECT_STORAGE_WRITE_FAILED', message: 'Private attachment storage is temporarily unavailable' });
    }
  }
}
