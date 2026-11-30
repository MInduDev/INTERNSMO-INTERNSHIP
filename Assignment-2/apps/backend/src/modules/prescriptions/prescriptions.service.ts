import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { AppointmentStatus, InventoryMovementType, MedicationAdministrationStatus, NotificationChannel, NotificationEventType, Prisma, UserRole } from '@prisma/client';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { createCipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import sharp from 'sharp';
import { ConfigService } from '@nestjs/config';
import { AuthenticatedActor } from '../../common/auth-types';
import { TenantContextService } from '../../common/tenant-context.service';
import { PrismaService } from '../prisma/prisma.service';
import { CLINICAL_OBJECT_STORAGE, ClinicalObjectStorage } from '../medical-records/clinical-object-storage';
import { CorrectMedicationAdministrationDto, CreateMedicationAdministrationDto, CreatePrescriptionDto, MedicineSearchQueryDto, PrescriptionListQueryDto } from './prescriptions.dto';
import { NotificationsService } from '../notifications/notifications.service';

type Tx = Prisma.TransactionClient;

@Injectable()
export class PrescriptionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    @Inject(CLINICAL_OBJECT_STORAGE) private readonly storage: ClinicalObjectStorage,
    @Optional() private readonly notifications?: NotificationsService,
    @Optional() private readonly config?: ConfigService,
  ) {}

  private async readSignature(stream: Readable): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    return Buffer.concat(chunks);
  }

  private assertDoctor(actor: AuthenticatedActor): void {
    if (actor.role !== UserRole.DOCTOR) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only Doctors may create prescriptions' });
  }

  private encryptReason(reason: string): { bytes: Buffer; version: number } {
    const keyText = this.config?.get<string>('CLINICAL_ENCRYPTION_KEY');
    if (!keyText || Buffer.byteLength(keyText, 'utf8') < 32) {
      throw new ForbiddenException({ code: 'CLINICAL_ENCRYPTION_NOT_CONFIGURED', message: 'Clinical encryption is not configured' });
    }
    const key = createHash('sha256').update(keyText).digest();
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([cipher.update(reason, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return { bytes: Buffer.concat([Buffer.from([1]), iv, tag, ciphertext]), version: 1 };
  }

  private async buildPdf(prescriptionId: string, hospitalName: string, doctorName: string, patientName: string, signedAt: Date, signature: Buffer | null, signatureKey: string | null, items: Array<{ medicine: { name: string; form: string; strength: string | null }; dosage: string; frequency: string; durationDays: number; specialInstructions: string | null; quantity: Prisma.Decimal | null; quantityUnit: string | null; routeOfAdministration: string | null; refillsRemaining: number }>): Promise<Buffer> {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    const page = pdf.addPage([595, 842]);
    let y = 790;
    const line = (text: string, size = 10, boldFont = false) => {
      page.drawText(text, { x: 50, y, size, font: boldFont ? bold : font, maxWidth: 495 });
      y -= size + 8;
    };
    line(hospitalName, 18, true);
    line('Prescription', 16, true);
    line(`Prescription ID: ${prescriptionId}`);
    line(`Patient: ${patientName}`);
    line(`Prescribing Doctor: ${doctorName}`);
    line(`Signed: ${signedAt.toISOString()}`);
    y -= 8;
    for (const [index, item] of items.entries()) {
      const strength = item.medicine.strength ? ` ${item.medicine.strength}` : '';
      line(`${index + 1}. ${item.medicine.name}${strength} (${item.medicine.form})`, 11, true);
      line(`Dosage: ${item.dosage}  |  Frequency: ${item.frequency}  |  Duration: ${item.durationDays} day(s)`);
      if (item.quantity !== null) line(`Quantity: ${item.quantity.toString()}${item.quantityUnit ? ` ${item.quantityUnit}` : ''}`);
      if (item.routeOfAdministration) line(`Route: ${item.routeOfAdministration}`);
      line(`Refills remaining: ${item.refillsRemaining}`);
      if (item.specialInstructions) line(`Instructions: ${item.specialInstructions}`);
      y -= 4;
    }
    if (signature && signatureKey) {
      try {
        const signatureImage = signature.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
          ? await pdf.embedPng(signature)
          : await pdf.embedPng(await sharp(signature, { density: 300 }).resize(180, 50, { fit: 'contain', background: { r: 255, g: 255, b: 255, alpha: 0 } }).png().toBuffer());
        page.drawImage(signatureImage, { x: 50, y: Math.max(40, y - 50), width: 180, height: 50 });
        y -= 58;
      } catch {
        throw new ConflictException({ code: 'INVALID_DOCTOR_SIGNATURE', message: 'The Doctor signature must be a valid SVG or PNG image' });
      }
    } else {
      throw new ConflictException({ code: 'DOCTOR_SIGNATURE_REQUIRED', message: 'The prescribing Doctor must have an SVG or PNG signature stored before prescribing' });
    }
    line('Signed by the prescribing Doctor in MedCore HMS.', 9);
    return Buffer.from(await pdf.save());
  }

  async create(actor: AuthenticatedActor, dto: CreatePrescriptionDto, ip: string, requestId: string): Promise<unknown> {
    this.assertDoctor(actor);
    const hospitalId = actor.hospitalId;
    return this.tenantContext.runAsHospital(actor, hospitalId, ip, requestId, () =>
      this.prisma.withWriteContext(
        { userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId, role: actor.role, clientIp: ip, requestId },
        async (tx) => {
          const doctor = await tx.doctor.findFirst({ where: { userId: actor.userId, isActive: true, deletedAt: null }, select: { id: true, signatureStorageKey: true, user: { select: { firstName: true, lastName: true } } } });
          if (!doctor) throw new ForbiddenException({ code: 'DOCTOR_PROFILE_REQUIRED', message: 'An active Doctor profile is required' });
          const record = await tx.medicalRecord.findFirst({
            where: { id: dto.medicalRecordId, appointmentId: dto.appointmentId },
            include: { appointment: { select: { id: true, doctorId: true, patientId: true, status: true } }, doctor: { select: { id: true } } },
          });
          if (!record) throw new NotFoundException({ code: 'CLINICAL_CONTEXT_NOT_FOUND', message: 'The medical record was not found for this appointment' });
          if (record.appointment.status !== AppointmentStatus.IN_PROGRESS) throw new ConflictException({ code: 'ENCOUNTER_NOT_IN_PROGRESS', message: 'Prescriptions may only be created for an in-progress encounter' });
          if (record.appointment.doctorId !== doctor.id || record.createdByDoctorId !== doctor.id) {
            throw new ForbiddenException({ code: 'ASSIGNED_DOCTOR_REQUIRED', message: 'Only the assigned Doctor may prescribe for this encounter' });
          }
          if (!doctor.signatureStorageKey) {
            throw new ConflictException({ code: 'DOCTOR_SIGNATURE_REQUIRED', message: 'The prescribing Doctor must have an SVG or PNG signature stored before prescribing' });
          }
          const signatureKey = doctor.signatureStorageKey;
          const signature = await this.readSignature(await this.storage.get(signatureKey));
          if (!/\.svg$/i.test(signatureKey) && !signature.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
            throw new ConflictException({ code: 'INVALID_DOCTOR_SIGNATURE', message: 'The Doctor signature must be SVG or PNG' });
          }
          if (/\.svg$/i.test(signatureKey) && !/<svg[\s>]/i.test(signature.toString('utf8'))) {
            throw new ConflictException({ code: 'INVALID_DOCTOR_SIGNATURE', message: 'The Doctor signature must be SVG or PNG' });
          }
          const patient = await tx.patient.findFirst({
            where: { id: record.appointment.patientId, deletedAt: null },
            include: { user: { select: { firstName: true, lastName: true } } },
          });
          if (!patient) throw new NotFoundException({ code: 'PATIENT_NOT_FOUND', message: 'The encounter patient was not found' });
          const hospital = await tx.hospital.findUnique({ where: { id: hospitalId }, select: { name: true } });
          if (!hospital) throw new NotFoundException({ code: 'HOSPITAL_NOT_FOUND', message: 'Hospital was not found' });

          const canonicalItems = dto.items.map((item) => ({
            medicineId: item.medicineId,
            dosage: item.dosage.trim(),
            frequency: item.frequency,
            durationDays: item.durationDays,
            specialInstructions: item.specialInstructions?.trim() ?? null,
            quantity: item.quantity ?? null,
            quantityUnit: item.quantityUnit?.trim() ?? null,
            routeOfAdministration: item.routeOfAdministration?.trim() ?? null,
            refillsRemaining: item.refillsRemaining ?? 0,
          })).sort((a, b) => a.medicineId.localeCompare(b.medicineId));
          const canonical = createHash('sha256').update(JSON.stringify({
            encounterId: dto.appointmentId,
            medicalRecordId: dto.medicalRecordId,
            doctorId: doctor.id,
            patientId: patient.id,
            items: canonicalItems,
          })).digest('hex');
          const idempotencyKey = dto.idempotencyKey ? dto.idempotencyKey : canonical;
          const existingPrescription = await tx.prescription.findFirst({
            where: { idempotencyKey },
            include: { items: { include: { medicine: true }, orderBy: { lineNumber: 'asc' } }, doctor: { include: { user: { select: { firstName: true, lastName: true } } } }, patient: { include: { user: { select: { firstName: true, lastName: true } } } } },
          });
          if (existingPrescription) return this.present(existingPrescription);

          const medicineInventoryNow = new Date();
          const medicineRows = await Promise.all(dto.items.map((item) => tx.medicine.findFirst({
            where: {
              id: item.medicineId,
              isActive: true,
              batches: {
                some: {
                  expiresOn: { gt: medicineInventoryNow },
                  quantityOnHand: { gt: 0 },
                },
              },
            },
            select: { id: true, name: true, form: true, strength: true },
          })));
          if (medicineRows.some((medicine) => !medicine)) {
            throw new BadRequestException({ code: 'INVALID_MEDICINE', message: 'Every medicine must be an active medicine in this hospital catalogue' });
          }
          const seen = new Set<string>();
          dto.items.forEach((item) => {
            if (seen.has(item.medicineId)) throw new ConflictException({ code: 'DUPLICATE_MEDICINE', message: 'A prescription cannot contain the same medicine twice' });
            seen.add(item.medicineId);
            if ((item.quantity !== undefined) !== (item.quantityUnit !== undefined)) {
              throw new BadRequestException({ code: 'INVALID_QUANTITY', message: 'Quantity and quantityUnit must be supplied together' });
            }
          });

          const signedAt = new Date();
          const prescriptionId = randomUUID();
          const prescription = await tx.prescription.create({
            data: {
              id: prescriptionId,
              hospitalId,
              idempotencyKey,
              medicalRecordId: record.id,
              appointmentId: record.appointment.id,
              patientId: patient.id,
              doctorId: doctor.id,
              status: 'SIGNED',
              signedAt,
              signatureStorageKeySnapshot: signatureKey,
            },
          });
          const createdItems = await Promise.all(dto.items.map((item, index) =>
            tx.prescriptionItem.create({
              data: {
                hospitalId,
                prescriptionId: prescription.id,
                appointmentId: record.appointment.id,
                patientId: patient.id,
                medicineId: item.medicineId,
                lineNumber: index + 1,
                dosage: item.dosage.trim(),
                frequency: item.frequency,
                durationDays: item.durationDays,
                specialInstructions: item.specialInstructions?.trim() || null,
                quantity: item.quantity,
                quantityUnit: item.quantityUnit?.trim() || null,
                routeOfAdministration: item.routeOfAdministration?.trim() || null,
                refillsRemaining: item.refillsRemaining ?? 0,
              },
              include: { medicine: true },
            }),
          ));
          const orderedItems = createdItems.sort((a, b) => a.lineNumber - b.lineNumber);
          const pdfItems = orderedItems.map((created, index) => ({
            medicine: medicineRows[index]!,
            dosage: created.dosage,
            frequency: created.frequency,
            durationDays: created.durationDays,
            specialInstructions: created.specialInstructions,
            quantity: created.quantity,
            quantityUnit: created.quantityUnit,
            routeOfAdministration: created.routeOfAdministration,
            refillsRemaining: created.refillsRemaining,
          }));
          const pdfKey = `prescriptions/${hospitalId}/${prescription.id}.pdf`;
          const pdf = await this.buildPdf(
            prescription.id,
            hospital.name,
            `${doctor.user.firstName} ${doctor.user.lastName}`,
            `${patient.user.firstName} ${patient.user.lastName}`,
            signedAt,
            signature,
            signatureKey,
            pdfItems,
          );
          await this.storage.put(pdfKey, pdf, 'application/pdf');
          await tx.prescription.update({ where: { id: prescription.id }, data: { signedPdfStorageKey: pdfKey } });
          await tx.auditLog.create({
            data: {
              hospitalId,
              actorUserId: actor.userId,
              action: 'CREATE',
              targetType: 'Prescription',
              targetId: prescription.id,
              ipAddress: ip,
              requestId,
              occurredAt: signedAt,
            },
          });
          await this.notifications?.createEvent(tx, {
            hospitalId,
            recipientUserId: patient.userId,
            eventType: NotificationEventType.PRESCRIPTION_READY,
            idempotencyKey: `prescription:${prescription.id}:ready`,
            prescriptionId: prescription.id,
            channels: [NotificationChannel.SMS, NotificationChannel.IN_APP],
          });
          return this.present({ ...prescription, items: orderedItems }, pdfKey);
        },
      ),
    );
  }

  private async assertViewScope(actor: AuthenticatedActor, tx: Tx | PrismaService, prescription: { hospitalId: string; doctorId: string; patientId: string; appointmentId: string; patient: { userId: string } }): Promise<void> {
    if (actor.role === UserRole.PATIENT) {
      const patient = await tx.patient.findFirst({ where: { userId: actor.userId, deletedAt: null }, select: { id: true } });
      if (!patient || patient.id !== prescription.patientId) throw new ForbiddenException({ code: 'PATIENT_SCOPE_DENIED', message: 'Patient may only access their own prescriptions' });
      return;
    }
    if (actor.role === UserRole.DOCTOR) {
      const doctor = await tx.doctor.findFirst({ where: { userId: actor.userId, isActive: true, deletedAt: null }, select: { id: true } });
      if (!doctor || doctor.id !== prescription.doctorId) throw new ForbiddenException({ code: 'ASSIGNED_DOCTOR_REQUIRED', message: 'Doctor may only access their own prescriptions' });
      return;
    }
    if (actor.role === UserRole.PHARMACIST) {
      if (prescription.hospitalId !== actor.hospitalId) {
        throw new ForbiddenException({ code: 'HOSPITAL_SCOPE_DENIED', message: 'Pharmacist may only access prescriptions in their hospital' });
      }
      return;
    }
    throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'This role may not access prescriptions' });
  }

  async list(actor: AuthenticatedActor, query: PrescriptionListQueryDto, ip: string, requestId: string): Promise<{ items: unknown[]; page: number; pageSize: number; total: number }> {
    const hospitalId = actor.hospitalId;
    return this.tenantContext.runAsHospital(actor, hospitalId, ip, requestId, async () => {
      const where: Prisma.PrescriptionWhereInput = {};
      if (query.patientId) where.patientId = query.patientId;
      if (query.appointmentId) where.appointmentId = query.appointmentId;
      if (query.medicalRecordId) where.medicalRecordId = query.medicalRecordId;
      if (actor.role === UserRole.PATIENT) {
        const patient = await this.prisma.patient.findFirst({ where: { userId: actor.userId, deletedAt: null }, select: { id: true } });
        if (!patient) throw new ForbiddenException({ code: 'PATIENT_SCOPE_DENIED', message: 'Patient profile is required' });
        where.patientId = patient.id;
      } else if (actor.role === UserRole.DOCTOR) {
        const doctor = await this.prisma.doctor.findFirst({ where: { userId: actor.userId, isActive: true, deletedAt: null }, select: { id: true } });
        if (!doctor) throw new ForbiddenException({ code: 'DOCTOR_PROFILE_REQUIRED', message: 'Active Doctor profile is required' });
        where.doctorId = doctor.id;
      } else if (actor.role === UserRole.PHARMACIST) {
        where.status = 'SIGNED';
      } else throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'This role may not list prescriptions' });
      const page = query.page ?? 1;
      const pageSize = query.pageSize ?? 20;
      const [total, items] = await Promise.all([
        this.prisma.prescription.count({ where }),
        this.prisma.prescription.findMany({
          where,
          orderBy: { signedAt: 'desc' },
          skip: (page - 1) * pageSize,
          take: pageSize,
          include: { items: { include: { medicine: true }, orderBy: { lineNumber: 'asc' } }, doctor: { include: { user: { select: { firstName: true, lastName: true } } } }, patient: { include: { user: { select: { firstName: true, lastName: true } } } } },
        }),
      ]);
      const dispenseMovements = actor.role === UserRole.PHARMACIST && items.length
        ? await this.prisma.inventoryMovement.findMany({
          where: {
            prescriptionItemId: { in: items.flatMap((prescription) => prescription.items.map((item) => item.id)) },
            movementType: InventoryMovementType.DISPENSE,
          },
          select: { prescriptionItemId: true },
        })
        : [];
      const dispensedItemIds = new Set(dispenseMovements.map((movement) => movement.prescriptionItemId).filter((id): id is string => id !== null));
      return {
        items: items.map((item) => ({
          ...this.present(item),
          ...(actor.role === UserRole.PHARMACIST && {
            isDispensed: item.items.length > 0 && item.items.every((prescriptionItem) => dispensedItemIds.has(prescriptionItem.id)),
          }),
        })),
        page,
        pageSize,
        total,
      };
    });
  }

  async get(actor: AuthenticatedActor, id: string, ip: string, requestId: string): Promise<unknown> {
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, ip, requestId, async () => {
      const prescription = await this.prisma.prescription.findFirst({
        where: { id },
        include: { items: { include: { medicine: true }, orderBy: { lineNumber: 'asc' } }, doctor: { include: { user: { select: { firstName: true, lastName: true } } } }, patient: { include: { user: { select: { firstName: true, lastName: true } } } } },
      });
      if (!prescription) throw new NotFoundException({ code: 'PRESCRIPTION_NOT_FOUND', message: 'Prescription was not found' });
      await this.assertViewScope(actor, this.prisma, prescription);
      return this.present(prescription);
    });
  }

  async history(actor: AuthenticatedActor, id: string, ip: string, requestId: string): Promise<unknown> {
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, ip, requestId, async () => {
      const prescription = await this.prisma.prescription.findFirst({
        where: { id },
        include: { items: { include: { medicine: true }, orderBy: { lineNumber: 'asc' } }, doctor: { include: { user: { select: { firstName: true, lastName: true } } } }, patient: { include: { user: { select: { firstName: true, lastName: true } } } } },
      });
      if (!prescription) throw new NotFoundException({ code: 'PRESCRIPTION_NOT_FOUND', message: 'Prescription was not found' });
      await this.assertViewScope(actor, this.prisma, prescription);
      const audit = await this.prisma.auditLog.findMany({
        where: { targetType: 'Prescription', targetId: id },
        orderBy: { occurredAt: 'asc' },
        select: { action: true, actorUserId: true, occurredAt: true, requestId: true, ipAddress: true },
      });
      return { prescription: this.present(prescription), audit };
    });
  }

  async downloadPdf(actor: AuthenticatedActor, id: string, ip: string, requestId: string): Promise<{ stream: Readable }> {
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, ip, requestId, async () => {
      const prescription = await this.prisma.prescription.findFirst({
        where: { id },
        include: { items: true, patient: { include: { user: true } } },
      });
      if (!prescription) throw new NotFoundException({ code: 'PRESCRIPTION_NOT_FOUND', message: 'Prescription was not found' });
      await this.assertViewScope(actor, this.prisma, prescription);
      if (!prescription.signedPdfStorageKey) throw new ConflictException({ code: 'PRESCRIPTION_PDF_PENDING', message: 'The signed PDF is not available yet' });
      return { stream: await this.storage.get(prescription.signedPdfStorageKey) };
    });
  }

  async createMedicationAdministration(actor: AuthenticatedActor, dto: CreateMedicationAdministrationDto, ip: string, requestId: string): Promise<unknown> {
    if (actor.role !== UserRole.NURSE) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only Nurses may record medication administration' });
    if (dto.status === MedicationAdministrationStatus.NOT_GIVEN && !dto.reason?.trim()) {
      throw new BadRequestException({ code: 'ADMINISTRATION_REASON_REQUIRED', message: 'NOT_GIVEN requires a non-empty reason' });
    }
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, ip, requestId, () => this.prisma.withWriteContext({
      userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp: ip, requestId,
    }, async (tx) => {
      if (dto.idempotencyKey) {
        const existing = await tx.medicationAdministration.findFirst({ where: { hospitalId: actor.hospitalId, idempotencyKey: dto.idempotencyKey } });
        if (existing) return existing;
      }
      const assignment = await tx.nursePatientAssignment.findFirst({ where: { hospitalId: actor.hospitalId, nurseUserId: actor.userId, patientId: dto.patientId, endedAt: null } });
      if (!assignment) throw new ForbiddenException({ code: 'NURSE_ASSIGNMENT_REQUIRED', message: 'The patient is not actively assigned to this Nurse' });
      const prescription = await tx.prescription.findFirst({
        where: { id: dto.prescriptionId, hospitalId: actor.hospitalId, patientId: dto.patientId, status: 'SIGNED' },
        select: { id: true, patientId: true },
      });
      if (!prescription) throw new NotFoundException({ code: 'PRESCRIPTION_NOT_FOUND', message: 'A signed prescription was not found for this patient' });
      const item = await tx.prescriptionItem.findFirst({
        where: { id: dto.prescriptionItemId, prescriptionId: dto.prescriptionId, patientId: dto.patientId, hospitalId: actor.hospitalId },
        select: { id: true },
      });
      if (!item) throw new NotFoundException({ code: 'PRESCRIPTION_ITEM_NOT_FOUND', message: 'The prescription item was not found for this patient' });
      const encrypted = dto.reason?.trim() ? this.encryptReason(dto.reason.trim()) : null;
      const event = await tx.medicationAdministration.create({
        data: {
          hospitalId: actor.hospitalId, prescriptionId: prescription.id, prescriptionItemId: item.id, patientId: dto.patientId,
          nurseUserId: actor.userId, status: dto.status, occurredAt: new Date(),
          reasonCiphertext: encrypted ? new Uint8Array(encrypted.bytes) : null, encryptionKeyVersion: encrypted?.version ?? null,
          idempotencyKey: dto.idempotencyKey ?? null,
        },
      });
      await tx.auditLog.create({ data: { hospitalId: actor.hospitalId, actorUserId: actor.userId, action: 'CREATE', targetType: 'MedicationAdministration', targetId: event.id, ipAddress: ip, requestId, occurredAt: new Date() } });
      return event;
    }));
  }

  async listMedicationAdministrations(actor: AuthenticatedActor, prescriptionId: string): Promise<unknown[]> {
    if (actor.role !== UserRole.NURSE && actor.role !== UserRole.DOCTOR) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'This role cannot read medication administration events' });
    const prescription = await this.prisma.prescription.findFirst({
      where: { id: prescriptionId, hospitalId: actor.hospitalId, status: 'SIGNED' },
      select: { id: true, patientId: true, doctorId: true },
    });
    if (!prescription) throw new NotFoundException({ code: 'PRESCRIPTION_NOT_FOUND', message: 'Prescription was not found' });
    if (actor.role === UserRole.NURSE) {
      const assignment = await this.prisma.nursePatientAssignment.findFirst({ where: { hospitalId: actor.hospitalId, nurseUserId: actor.userId, patientId: prescription.patientId, endedAt: null } });
      if (!assignment) throw new ForbiddenException({ code: 'NURSE_ASSIGNMENT_REQUIRED', message: 'The patient is not actively assigned to this Nurse' });
    } else {
      const doctor = await this.prisma.doctor.findFirst({ where: { id: prescription.doctorId, userId: actor.userId, hospitalId: actor.hospitalId, isActive: true, deletedAt: null } });
      if (!doctor) throw new ForbiddenException({ code: 'ASSIGNED_DOCTOR_REQUIRED', message: 'Only the assigned Doctor may read these events' });
    }
    return this.prisma.medicationAdministration.findMany({
      where: { hospitalId: actor.hospitalId, prescriptionId },
      include: { corrections: { orderBy: { createdAt: 'asc' } } },
      orderBy: { occurredAt: 'desc' },
    });
  }

  async correctMedicationAdministration(actor: AuthenticatedActor, administrationId: string, dto: CorrectMedicationAdministrationDto, ip: string, requestId: string): Promise<unknown> {
    if (actor.role !== UserRole.NURSE) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only the original administering Nurse may create a correction' });
    if (!dto.correctionReason?.trim()) throw new BadRequestException({ code: 'CORRECTION_REASON_REQUIRED', message: 'A correction reason is required' });
    if (dto.status === MedicationAdministrationStatus.NOT_GIVEN && !dto.reason?.trim()) {
      throw new BadRequestException({ code: 'ADMINISTRATION_REASON_REQUIRED', message: 'NOT_GIVEN requires a non-empty reason' });
    }
    return this.tenantContext.runAsHospital(actor, actor.hospitalId, ip, requestId, () => this.prisma.withWriteContext({
      userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp: ip, requestId,
    }, async (tx) => {
      const event = await tx.medicationAdministration.findFirst({ where: { id: administrationId, hospitalId: actor.hospitalId } });
      if (!event) throw new NotFoundException({ code: 'ADMINISTRATION_NOT_FOUND', message: 'Medication administration event was not found' });
      if (event.nurseUserId !== actor.userId) throw new ForbiddenException({ code: 'ORIGINAL_NURSE_REQUIRED', message: 'Only the original administering Nurse may correct this event' });
      const correctionReasonPayload = JSON.stringify({
        correctionReason: dto.correctionReason.trim(),
        ...(dto.reason?.trim() ? { notGivenReason: dto.reason.trim() } : {}),
      });
      const encrypted = this.encryptReason(correctionReasonPayload);
      const correction = await tx.medicationAdministrationCorrection.create({
        data: {
          hospitalId: actor.hospitalId, administrationId: event.id, correctedByUserId: actor.userId, status: dto.status,
          reasonCiphertext: new Uint8Array(encrypted.bytes), encryptionKeyVersion: encrypted.version, occurredAt: new Date(),
        },
      });
      await tx.auditLog.create({ data: { hospitalId: actor.hospitalId, actorUserId: actor.userId, action: 'UPDATE', targetType: 'MedicationAdministrationCorrection', targetId: correction.id, ipAddress: ip, requestId, occurredAt: new Date() } });
      return correction;
    }));
  }

  async searchMedicines(actor: AuthenticatedActor, query: MedicineSearchQueryDto): Promise<{ items: unknown[]; page: number; pageSize: number; total: number }> {
    if (actor.role !== UserRole.DOCTOR && actor.role !== UserRole.PHARMACIST) {
      throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only Doctors and Pharmacists may search medicines' });
    }
    const now = new Date();
    const where: Prisma.MedicineWhereInput = {
      isActive: true,
      batches: {
        some: {
          expiresOn: { gt: now },
          quantityOnHand: { gt: 0 },
        },
      },
    };
    if (query.search?.trim()) {
      const search = query.search.trim();
      where.OR = [{ name: { contains: search, mode: 'insensitive' } }, { searchName: { contains: search, mode: 'insensitive' } }];
    }
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const [total, items] = await Promise.all([
      this.prisma.medicine.count({ where }),
      this.prisma.medicine.findMany({
        where,
        orderBy: { name: 'asc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          batches: {
            where: { expiresOn: { gt: now }, quantityOnHand: { gt: 0 } },
            orderBy: [{ expiresOn: 'asc' }, { firstReceivedAt: 'asc' }],
            select: { id: true, batchNumber: true, expiresOn: true, quantityOnHand: true, quantityQuarantined: true },
          },
        },
      }),
    ]);
    return { items, page, pageSize, total };
  }

  private present(prescription: Record<string, unknown> & { signedPdfStorageKey?: string | null }, pdfKey?: string): Record<string, unknown> {
    return { ...prescription, signedPdfStorageKey: pdfKey ?? prescription.signedPdfStorageKey, status: prescription.signedAt ? 'SIGNED' : 'DRAFT' };
  }
}
