import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LabOrderStatus, LabResultStatus, LabTestStatus, NotificationChannel, NotificationEventType, Prisma, ResultFlag, UserRole } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { AuthenticatedActor } from '../../common/auth-types';
import { TenantContextService } from '../../common/tenant-context.service';
import { PrismaService } from '../prisma/prisma.service';
import { CLINICAL_OBJECT_STORAGE, ClinicalObjectStorage } from '../medical-records/clinical-object-storage';
import { CollectLabSampleDto, CreateLabOrderDto, CreateLabResultDto, CreateLabTestDto, LabOrderListQueryDto, ReviewLabResultDto } from './laboratory.dto';
import { validateLabReportFile } from './laboratory-file.validation';

type Tx = Prisma.TransactionClient;

@Injectable()
export class LaboratoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly config: ConfigService,
    @Inject(CLINICAL_OBJECT_STORAGE) private readonly storage: ClinicalObjectStorage,
  ) {}

  private target(actor: AuthenticatedActor): string {
    if (actor.role === UserRole.SUPER_ADMIN) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Super Admin has no direct laboratory workflow permission' });
    return actor.hospitalId;
  }

  private key(): string {
    const key = this.config.get<string>('CLINICAL_ENCRYPTION_KEY');
    if (!key || Buffer.byteLength(key, 'utf8') < 32) throw new ServiceUnavailableException({ code: 'LAB_ENCRYPTION_NOT_CONFIGURED', message: 'Laboratory result encryption is not configured' });
    return key;
  }

  private keyVersion(): number {
    const version = Number(this.config.get<string>('CLINICAL_ENCRYPTION_KEY_VERSION') ?? '1');
    if (!Number.isSafeInteger(version) || version < 1) throw new ServiceUnavailableException({ code: 'LAB_ENCRYPTION_NOT_CONFIGURED', message: 'Laboratory result encryption key version is invalid' });
    return version;
  }

  async dashboardSummary(actor: AuthenticatedActor) {
    if (actor.role !== UserRole.LAB_TECHNICIAN) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Lab Technician dashboard metrics require Lab Technician' });
    const hospitalId = this.target(actor);
    return this.tenantContext.runAsHospital(actor, hospitalId, '', '', async () => {
      const rows = await this.prisma.labOrder.groupBy({
        by: ['status'], where: { hospitalId }, _count: { _all: true },
      });
      return Object.fromEntries(rows.map((row) => [row.status, row._count._all]));
    });
  }

  private isLatestRevisionConflict(error: unknown): boolean {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2039') return false;
    const meta = error.meta as { code?: unknown; message?: unknown; driverAdapterError?: unknown } | undefined;
    const adapterError = meta?.driverAdapterError;
    const cause = adapterError && typeof adapterError === 'object'
      ? (adapterError as Record<string, unknown>).cause
      : undefined;
    const details = cause && typeof cause === 'object' ? cause as Record<string, unknown> : undefined;
    const code = meta?.code ?? details?.originalCode;
    const message = meta?.message ?? details?.originalMessage;
    return code === '23514' && message === 'LabResult predecessor is not the latest terminal revision';
  }

  async listTests(actor: AuthenticatedActor, search?: string) {
    if (actor.role !== UserRole.DOCTOR && actor.role !== UserRole.LAB_TECHNICIAN && actor.role !== UserRole.HOSPITAL_ADMIN) {
      throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Catalogue access not permitted for this role' });
    }
    return this.tenantContext.runAsHospital(actor, this.target(actor), '', '', () => {
      const where: Prisma.LabTestWhereInput = { isActive: true };
      if (search) {
        where.OR = [
          { code: { contains: search, mode: 'insensitive' } },
          { name: { contains: search, mode: 'insensitive' } },
        ];
      }
      return this.prisma.labTest.findMany({ where, include: { referenceRanges: true }, orderBy: { name: 'asc' } });
    });
  }

  async createTest(actor: AuthenticatedActor, dto: CreateLabTestDto, ip: string, requestId: string) {
    if (actor.role !== UserRole.LAB_TECHNICIAN && actor.role !== UserRole.HOSPITAL_ADMIN) {
      throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only Lab Technicians and Hospital Admins may configure the laboratory catalogue' });
    }
    const hospitalId = this.target(actor);
    return this.tenantContext.runAsHospital(actor, hospitalId, ip, requestId, () =>
      this.prisma.withWriteContext({ userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId, role: actor.role, clientIp: ip, requestId }, async (tx) => {
        const test = await tx.labTest.create({
          data: {
            hospitalId,
            code: dto.code.trim().toUpperCase(),
            name: dto.name.trim(),
            testType: dto.testType.trim(),
            price: dto.price,
            isActive: true,
          },
        });
        if (dto.referenceRanges && dto.referenceRanges.length > 0) {
          for (const rr of dto.referenceRanges) {
            await tx.labReferenceRange.create({
              data: {
                hospitalId,
                labTestId: test.id,
                analyteCode: rr.analyteCode.trim().toUpperCase(),
                analyteName: rr.analyteName.trim(),
                sexCategory: rr.sexCategory,
                lowerBound: rr.lowerBound,
                upperBound: rr.upperBound,
                unit: rr.unit.trim(),
                effectiveFrom: new Date(),
              },
            });
          }
        }
        const createdTest = await tx.labTest.findUnique({ where: { id: test.id }, include: { referenceRanges: true } });
        await tx.auditLog.create({
          data: {
            hospitalId,
            actorUserId: actor.userId,
            action: 'CREATE',
            targetType: 'LabTest',
            targetId: test.id,
            ipAddress: ip,
            requestId,
            occurredAt: new Date(),
          },
        });
        return createdTest ?? test;
      }),
    );
  }

  async createOrder(actor: AuthenticatedActor, dto: CreateLabOrderDto, ip: string, requestId: string) {
    if (actor.role !== UserRole.DOCTOR) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only Doctors may create laboratory test orders' });
    const hospitalId = this.target(actor);
    return this.tenantContext.runAsHospital(actor, hospitalId, ip, requestId, () =>
      this.prisma.withWriteContext({ userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId, role: actor.role, clientIp: ip, requestId }, async (tx) => {
        const doctor = await tx.doctor.findFirst({ where: { userId: actor.userId, isActive: true, deletedAt: null }, select: { id: true } });
        if (!doctor) throw new ForbiddenException({ code: 'DOCTOR_PROFILE_REQUIRED', message: 'An active Doctor profile is required' });
        const record = await tx.medicalRecord.findFirst({
          where: { id: dto.medicalRecordId, appointmentId: dto.appointmentId },
          include: { appointment: { select: { id: true, doctorId: true, patientId: true, status: true } } },
        });
        if (!record) throw new NotFoundException({ code: 'CLINICAL_CONTEXT_NOT_FOUND', message: 'The encounter was not found' });
        if (record.appointment.status !== 'IN_PROGRESS' || record.appointment.doctorId !== doctor.id || record.createdByDoctorId !== doctor.id) {
          throw new ForbiddenException({ code: 'ASSIGNED_DOCTOR_REQUIRED', message: 'Only the assigned Doctor may order tests for this in-progress encounter' });
        }
        if (new Set(dto.labTestIds).size !== dto.labTestIds.length) throw new ConflictException({ code: 'DUPLICATE_LAB_TEST', message: 'A laboratory order cannot contain the same test twice' });
        const tests = await tx.labTest.findMany({ where: { id: { in: dto.labTestIds }, isActive: true } });
        if (tests.length !== dto.labTestIds.length) throw new BadRequestException({ code: 'INVALID_LAB_TEST', message: 'Every test must be active in this hospital catalogue' });
        const order = await tx.labOrder.create({ data: {
          id: randomUUID(), hospitalId, medicalRecordId: record.id, appointmentId: record.appointment.id,
          patientId: record.appointment.patientId, orderedByUserId: actor.userId, status: LabOrderStatus.ORDERED,
        } });
        await Promise.all(dto.labTestIds.map((labTestId, index) => tx.labOrderTest.create({ data: {
          hospitalId, labOrderId: order.id, labTestId, appointmentId: record.appointment.id,
          patientId: record.appointment.patientId, lineNumber: index + 1, status: LabTestStatus.PENDING,
        } })));
        await tx.auditLog.create({ data: { hospitalId, actorUserId: actor.userId, action: 'CREATE', targetType: 'LabOrder', targetId: order.id, ipAddress: ip, requestId, occurredAt: new Date() } });
        return this.getInTx(tx, hospitalId, order.id);
      }),
    );
  }

  private async getInTx(tx: Tx, hospitalId: string, id: string) {
    return tx.labOrder.findFirst({ where: { id, hospitalId }, include: { tests: { orderBy: { lineNumber: 'asc' }, include: { labTest: true, results: { orderBy: { revision: 'desc' }, include: { observations: true } } } } } });
  }

  async collect(actor: AuthenticatedActor, orderId: string, dto: CollectLabSampleDto, ip: string, requestId: string) {
    if (actor.role !== UserRole.RECEPTIONIST && actor.role !== UserRole.LAB_TECHNICIAN) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only Receptionists and Lab Technicians may collect samples' });
    const hospitalId = this.target(actor);
    return this.tenantContext.runAsHospital(actor, hospitalId, ip, requestId, async () => {
      try {
        return await this.prisma.withWriteContext({ userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId, role: actor.role, clientIp: ip, requestId }, async (tx) => {
          const order = await tx.labOrder.findFirst({ where: { id: orderId }, select: { id: true, status: true, sampleCollectedAt: true } });
          if (!order) throw new NotFoundException({ code: 'LAB_ORDER_NOT_FOUND', message: 'Laboratory order was not found' });
          if (order.status !== LabOrderStatus.ORDERED || order.sampleCollectedAt) throw new ConflictException({ code: 'INVALID_LAB_ORDER_TRANSITION', message: 'The sample has already been collected or the order is no longer collectable' });
          const updatedCount = await tx.labOrder.updateMany({
            where: { id: orderId, status: LabOrderStatus.ORDERED, sampleCollectedAt: null },
            data: { sampleIdentifier: dto.sampleIdentifier.trim(), sampleCollectedAt: new Date(), sampleCollectedByUserId: actor.userId, status: LabOrderStatus.SAMPLE_COLLECTED },
          });
          if (updatedCount.count !== 1) throw new ConflictException({ code: 'INVALID_LAB_ORDER_TRANSITION', message: 'The order changed while the sample was being collected' });
          await tx.auditLog.create({ data: { hospitalId, actorUserId: actor.userId, action: 'UPDATE', targetType: 'LabOrder', targetId: orderId, ipAddress: ip, requestId, occurredAt: new Date() } });
          return tx.labOrder.findFirst({ where: { id: orderId } });
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new ConflictException({ code: 'LAB_SAMPLE_IDENTIFIER_IN_USE', message: 'This sample identifier is already in use at this hospital' });
        }
        throw error;
      }
    });
  }

  async startProcessing(actor: AuthenticatedActor, orderId: string, testId: string, ip: string, requestId: string) {
    if (actor.role !== UserRole.LAB_TECHNICIAN) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only Lab Technicians may start laboratory processing' });
    const hospitalId = this.target(actor);
    return this.tenantContext.runAsHospital(actor, hospitalId, ip, requestId, () =>
      this.prisma.withWriteContext({ userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId, role: actor.role, clientIp: ip, requestId }, async (tx) => {
        const order = await tx.labOrder.findFirst({ where: { id: orderId }, select: { id: true, status: true, sampleCollectedAt: true } });
        const test = await tx.labOrderTest.findFirst({ where: { id: testId, labOrderId: orderId }, select: { id: true, status: true } });
        if (!order || !test) throw new NotFoundException({ code: 'LAB_ORDER_TEST_NOT_FOUND', message: 'The laboratory order test was not found' });
        if (!order.sampleCollectedAt) throw new ConflictException({ code: 'SAMPLE_NOT_COLLECTED', message: 'A sample must be collected before processing' });
        if (test.status !== LabTestStatus.PENDING) throw new ConflictException({ code: 'INVALID_LAB_TEST_TRANSITION', message: 'Only PENDING tests may enter processing' });
        const transitioned = await tx.labOrderTest.updateMany({
          where: { id: testId, labOrderId: orderId, status: LabTestStatus.PENDING },
          data: { status: LabTestStatus.PROCESSING },
        });
        if (transitioned.count !== 1) throw new ConflictException({ code: 'INVALID_LAB_TEST_TRANSITION', message: 'The test status changed while processing was starting' });
        await tx.auditLog.create({ data: { hospitalId, actorUserId: actor.userId, action: 'UPDATE', targetType: 'LabOrderTest', targetId: testId, ipAddress: ip, requestId, occurredAt: new Date() } });
        return tx.labOrderTest.findFirst({ where: { id: testId } });
      }),
    );
  }

  private async encryptReason(tx: Tx, reason: string): Promise<{ ciphertext: Uint8Array<ArrayBuffer>; version: number }> {
    const encrypted = await tx.$queryRaw<Array<{ ciphertext: Uint8Array }>>`SELECT pgp_sym_encrypt(${reason.trim()}, ${this.key()}, 'cipher-algo=aes256') AS ciphertext`;
    const ciphertext = encrypted[0]?.ciphertext;
    if (!ciphertext || ciphertext.byteLength === 0) throw new ServiceUnavailableException({ code: 'LAB_ENCRYPTION_FAILED', message: 'Laboratory result reason could not be encrypted' });
    const bytes = new Uint8Array(ciphertext.byteLength);
    bytes.set(ciphertext);
    return { ciphertext: bytes, version: this.keyVersion() };
  }

  async enterResult(actor: AuthenticatedActor, orderId: string, testId: string, dto: CreateLabResultDto, ip: string, requestId: string) {
    if (actor.role !== UserRole.LAB_TECHNICIAN) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only Lab Technicians may enter laboratory results' });
    const hospitalId = this.target(actor);
    return this.tenantContext.runAsHospital(actor, hospitalId, ip, requestId, async () => {
      try {
        return await this.prisma.withWriteContext({ userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId, role: actor.role, clientIp: ip, requestId }, async (tx) => {
        const test = await tx.labOrderTest.findFirst({ where: { id: testId, labOrderId: orderId }, include: { labTest: true, order: { select: { sampleCollectedAt: true, patientId: true } } } });
        if (!test) throw new NotFoundException({ code: 'LAB_ORDER_TEST_NOT_FOUND', message: 'The laboratory order test was not found' });
        await tx.$queryRaw`SELECT "id" FROM "LabOrderTest" WHERE "id" = ${testId} AND "labOrderId" = ${orderId} FOR UPDATE`;
        if (!test.order.sampleCollectedAt) throw new ConflictException({ code: 'SAMPLE_NOT_COLLECTED', message: 'A sample must be collected before result entry' });
        const latest = await tx.labResult.findFirst({ where: { orderTestId: testId, orderTest: { labOrderId: orderId } }, orderBy: { revision: 'desc' } });
        let revision = 1;
        let supersedes: string | null = null;
        let reasonCiphertext: Uint8Array<ArrayBuffer> | null = null;
        let keyVersion: number | null = null;
        if (latest) {
          if (latest.status !== LabResultStatus.APPROVED && latest.status !== LabResultStatus.REJECTED) throw new ConflictException({ code: 'LAB_RESULT_CURRENT_NOT_TERMINAL', message: 'A revision cannot be opened while the latest revision is draft or submitted' });
          if (!dto.revisionReason?.trim()) throw new BadRequestException({ code: 'REVISION_REASON_REQUIRED', message: 'A revision reason is required for result corrections' });
          revision = latest.revision + 1;
          supersedes = latest.id;
          const encrypted = await this.encryptReason(tx, dto.revisionReason);
          reasonCiphertext = encrypted.ciphertext;
          keyVersion = encrypted.version;
        } else if (test.status !== LabTestStatus.PROCESSING) {
          throw new ConflictException({ code: 'LAB_TEST_NOT_PROCESSING', message: 'The test must be processing before the first result revision' });
        }
        const status = dto.initialStatus === 'SUBMITTED' ? LabResultStatus.SUBMITTED : LabResultStatus.DRAFT;
        const submittedAt = status === LabResultStatus.SUBMITTED ? new Date() : null;
        const result = await tx.labResult.create({ data: {
          id: randomUUID(), hospitalId, orderTestId: testId, labTestId: test.labTestId, revision, status,
          uploadedByUserId: actor.userId, submittedAt, supersedesResultId: supersedes,
          revisionReasonCiphertext: reasonCiphertext, encryptionKeyVersion: keyVersion,
        } });
        for (const observation of dto.observations) {
          if ((observation.valueNumeric === undefined) === (observation.valueText === undefined)) throw new BadRequestException({ code: 'INVALID_OBSERVATION_VALUE', message: 'Exactly one numeric or text value is required' });
          let flag: ResultFlag = ResultFlag.UNCLASSIFIED;
          let range: { id: string; lowerBound: Prisma.Decimal | null; upperBound: Prisma.Decimal | null; unit: string } | null = null;
          if (observation.referenceRangeId) {
            range = await tx.labReferenceRange.findFirst({ where: { id: observation.referenceRangeId, labTestId: test.labTestId, analyteCode: observation.analyteCode } });
            if (!range) throw new BadRequestException({ code: 'INVALID_REFERENCE_RANGE', message: 'The reference range is not valid for this test and analyte' });
          } else {
            const patient = await tx.patient.findFirst({
              where: { id: test.order.patientId },
              select: { dateOfBirth: true, sexForReferenceRange: true },
            });
            const collectedOn = test.order.sampleCollectedAt ? new Date(test.order.sampleCollectedAt) : new Date();
            const candidates = await tx.labReferenceRange.findMany({
              where: {
                labTestId: test.labTestId,
                analyteCode: observation.analyteCode,
                effectiveFrom: { lte: collectedOn },
                OR: [{ effectiveTo: null }, { effectiveTo: { gte: collectedOn } }],
              },
            });
            const sex = patient?.sexForReferenceRange;
            const preferredSex = sex === 'MALE' || sex === 'FEMALE' ? sex : null;
            const sexCandidates = preferredSex
              ? candidates.filter((candidate) => candidate.sexCategory === preferredSex)
              : candidates.filter((candidate) => candidate.sexCategory === 'ANY');
            const sexFallback = preferredSex
              ? sexCandidates.length ? sexCandidates : candidates.filter((candidate) => candidate.sexCategory === 'ANY')
              : sexCandidates;
            let ageMatches: typeof sexFallback;
            if (patient?.dateOfBirth) {
              const birth = new Date(patient.dateOfBirth);
              const ageDays = Math.max(0, Math.floor((collectedOn.getTime() - birth.getTime()) / 86400000));
              ageMatches = sexFallback.filter((candidate) =>
                (candidate.minAgeDays === null || candidate.minAgeDays <= ageDays)
                && (candidate.maxAgeDays === null || ageDays < candidate.maxAgeDays),
              );
            } else {
              ageMatches = sexFallback.filter((candidate) => candidate.minAgeDays === null && candidate.maxAgeDays === null);
            }
            if (ageMatches.length === 1) range = ageMatches[0];
          }
          if (range && observation.valueNumeric !== undefined) {
            const value = new Prisma.Decimal(observation.valueNumeric);
            if (range.lowerBound && value.lessThan(range.lowerBound)) flag = ResultFlag.LOW;
            else if (range.upperBound && value.greaterThan(range.upperBound)) flag = ResultFlag.HIGH;
            else flag = ResultFlag.NORMAL;
          }
          await tx.labResultObservation.create({ data: {
            hospitalId, labResultId: result.id, labTestId: test.labTestId, analyteCode: observation.analyteCode,
            analyteName: observation.analyteName, valueNumeric: observation.valueNumeric,
            valueText: observation.valueText?.trim(), unit: observation.unit?.trim() ?? range?.unit,
            referenceRangeId: range?.id, referenceLowerSnapshot: range?.lowerBound,
            referenceUpperSnapshot: range?.upperBound, referenceUnitSnapshot: range?.unit, flag,
          } });
        }
        await tx.auditLog.create({ data: { hospitalId, actorUserId: actor.userId, action: 'CREATE', targetType: 'LabResult', targetId: result.id, ipAddress: ip, requestId, occurredAt: new Date() } });
        return tx.labResult.findFirst({ where: { id: result.id }, include: { observations: true, attachments: true } });
        });
      } catch (error) {
        if (this.isLatestRevisionConflict(error)) {
          throw new ConflictException({ code: 'LAB_RESULT_REVISION_CONFLICT', message: 'The latest result revision changed while the correction was being created' });
        }
        throw error;
      }
    });
  }

  async submitLatest(actor: AuthenticatedActor, orderId: string, testId: string, ip: string, requestId: string) {
    if (actor.role !== UserRole.LAB_TECHNICIAN) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only Lab Technicians may submit laboratory results' });
    const hospitalId = this.target(actor);
    return this.tenantContext.runAsHospital(actor, hospitalId, ip, requestId, () =>
      this.prisma.withWriteContext({ userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId, role: actor.role, clientIp: ip, requestId }, async (tx) => {
        const latest = await tx.labResult.findFirst({ where: { orderTestId: testId, orderTest: { labOrderId: orderId } }, orderBy: { revision: 'desc' } });
        if (!latest) throw new NotFoundException({ code: 'LAB_RESULT_NOT_FOUND', message: 'No laboratory result revision was found' });
        if (latest.status !== LabResultStatus.DRAFT) throw new ConflictException({ code: 'INVALID_LAB_RESULT_TRANSITION', message: 'Only a draft result may be submitted' });
        if (latest.uploadedByUserId !== actor.userId) throw new ForbiddenException({ code: 'LAB_RESULT_ACCESS_DENIED', message: 'Only the uploader may submit this result revision' });
        const transitioned = await tx.labResult.updateMany({
          where: { id: latest.id, orderTestId: testId, status: LabResultStatus.DRAFT, uploadedByUserId: actor.userId },
          data: { status: LabResultStatus.SUBMITTED, submittedAt: new Date() },
        });
        if (transitioned.count !== 1) throw new ConflictException({ code: 'INVALID_LAB_RESULT_TRANSITION', message: 'The result changed while submission was processing' });
        await tx.auditLog.create({ data: { hospitalId, actorUserId: actor.userId, action: 'UPDATE', targetType: 'LabResult', targetId: latest.id, ipAddress: ip, requestId, occurredAt: new Date() } });
        return tx.labResult.findFirst({ where: { id: latest.id } });
      }),
    );
  }

  async reviewLatest(actor: AuthenticatedActor, orderId: string, testId: string, dto: ReviewLabResultDto, ip: string, requestId: string) {
    if (actor.role !== UserRole.LAB_TECHNICIAN) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only selected Lab Technicians may review laboratory reports' });
    if (!actor.canApproveLabReports) throw new ForbiddenException({ code: 'LAB_APPROVAL_NOT_ENABLED', message: 'Report approval capability is not enabled for this Lab Technician' });
    if (dto.status === 'REJECTED' && !dto.reason?.trim()) throw new BadRequestException({ code: 'REJECTION_REASON_REQUIRED', message: 'A rejection reason is required' });
    const hospitalId = this.target(actor);
    return this.tenantContext.runAsHospital(actor, hospitalId, ip, requestId, () =>
      this.prisma.withWriteContext({ userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId, role: actor.role, clientIp: ip, requestId }, async (tx) => {
        const latest = await tx.labResult.findFirst({ where: { orderTestId: testId, orderTest: { labOrderId: orderId } }, orderBy: { revision: 'desc' } });
        if (!latest) throw new NotFoundException({ code: 'LAB_RESULT_NOT_FOUND', message: 'No laboratory result revision was found' });
        if (latest.status !== LabResultStatus.SUBMITTED) throw new ConflictException({ code: 'LAB_RESULT_NOT_SUBMITTED', message: 'Only a submitted result can be reviewed' });
        if (latest.uploadedByUserId === actor.userId) throw new ForbiddenException({ code: 'LAB_APPROVER_MUST_DIFFER', message: 'The uploader and approver must be different Lab Technicians' });
        let reviewerReason: Uint8Array<ArrayBuffer> | null = null;
        let keyVersion: number | null = null;
        if (dto.status === 'REJECTED') {
          const encrypted = await this.encryptReason(tx, dto.reason!);
          reviewerReason = encrypted.ciphertext;
          keyVersion = encrypted.version;
        }
        const transition = await tx.labResult.updateMany({ where: { id: latest.id, orderTestId: testId, status: LabResultStatus.SUBMITTED }, data: {
          status: dto.status === 'APPROVED' ? LabResultStatus.APPROVED : LabResultStatus.REJECTED,
          reviewedByUserId: actor.userId,
          approvedAt: dto.status === 'APPROVED' ? new Date() : null,
          reviewerReasonCiphertext: reviewerReason,
          encryptionKeyVersion: keyVersion ?? latest.encryptionKeyVersion,
        } });
        if (transition.count !== 1) throw new ConflictException({ code: 'LAB_RESULT_NOT_SUBMITTED', message: 'The result changed while it was being reviewed' });
        const updated = await tx.labResult.findFirst({ where: { id: latest.id } });
        if (!updated) throw new NotFoundException({ code: 'LAB_RESULT_NOT_FOUND', message: 'The reviewed laboratory result was not found' });
        await tx.auditLog.create({ data: { hospitalId, actorUserId: actor.userId, action: 'UPDATE', targetType: 'LabResult', targetId: latest.id, ipAddress: ip, requestId, occurredAt: new Date() } });
        if (updated.status === LabResultStatus.APPROVED) {
          const test = await tx.labOrderTest.findFirst({ where: { id: testId, labOrderId: orderId }, select: { patientId: true, order: { select: { orderedByUserId: true } } } });
          if (test) {
            const patient = await tx.patient.findFirst({ where: { id: test.patientId }, select: { userId: true } });
            const recipientIds = [patient?.userId, test.order.orderedByUserId].filter((id): id is string => Boolean(id));
            const expiresAt = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);
            for (const recipientUserId of new Set(recipientIds)) {
              const notification = await tx.notification.create({
                data: {
                  hospitalId,
                  recipientUserId,
                  eventType: NotificationEventType.LAB_RESULT_APPROVED,
                  idempotencyKey: `lab-result:${latest.id}:approved:${recipientUserId}`,
                  labResultId: latest.id,
                },
              });
              const [recipient, preferences] = await Promise.all([
                tx.user.findFirst({ where: { hospitalId, id: recipientUserId, isActive: true }, select: { email: true } }),
                tx.notificationPreference.findMany({
                  where: { hospitalId, userId: recipientUserId, channel: NotificationChannel.EMAIL },
                  select: { channel: true, enabled: true },
                }),
              ]);
              const disabled = new Set(preferences.filter((preference) => !preference.enabled).map((preference) => preference.channel));
              const deliveries: Prisma.NotificationDeliveryCreateManyInput[] = [];
              if (!disabled.has(NotificationChannel.IN_APP)) {
                deliveries.push({ hospitalId, notificationId: notification.id, channel: NotificationChannel.IN_APP, expiresAt });
              }
              if (recipient?.email && !disabled.has(NotificationChannel.EMAIL)) {
                deliveries.push({ hospitalId, notificationId: notification.id, channel: NotificationChannel.EMAIL, expiresAt });
              }
              if (deliveries.length) await tx.notificationDelivery.createMany({ data: deliveries, skipDuplicates: true });
            }
          }
        }
        return updated;
      }),
    );
  }

  private assertOrderScope(actor: AuthenticatedActor, order: { patientId: string; appointment: { doctorId: string } | null; patient: { userId: string }; orderedByUserId: string }, doctorId?: string) {
    if (actor.role === UserRole.PATIENT && actor.userId === order.patient.userId) return;
    if (actor.role === UserRole.LAB_TECHNICIAN) return;
    if (actor.role === UserRole.DOCTOR) {
      if (actor.userId === order.orderedByUserId || (doctorId && order.appointment?.doctorId === doctorId)) return;
    }
    throw new ForbiddenException({ code: 'LAB_ORDER_ACCESS_DENIED', message: 'You are not authorized to access this laboratory order' });
  }

  async list(actor: AuthenticatedActor, query: LabOrderListQueryDto, ip: string, requestId: string) {
    const hospitalId = this.target(actor);
    if (actor.role !== UserRole.DOCTOR && actor.role !== UserRole.LAB_TECHNICIAN && actor.role !== UserRole.PATIENT && actor.role !== UserRole.RECEPTIONIST) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'This role cannot access laboratory orders' });
    return this.tenantContext.runAsHospital(actor, hospitalId, ip, requestId, async () => {
      const where: Prisma.LabOrderWhereInput = {};
      if (actor.role === UserRole.PATIENT) {
        const patient = await this.prisma.patient.findFirst({ where: { userId: actor.userId, deletedAt: null }, select: { id: true } });
        if (!patient) throw new ForbiddenException({ code: 'PATIENT_SCOPE_DENIED', message: 'Patient profile is not available' });
        where.patientId = patient.id;
        if (query.patientId && query.patientId !== patient.id) throw new ForbiddenException({ code: 'PATIENT_SCOPE_DENIED', message: 'Patient may only view their own laboratory orders' });
      } else if (actor.role === UserRole.DOCTOR) {
        const doctor = await this.prisma.doctor.findFirst({ where: { userId: actor.userId, isActive: true }, select: { id: true } });
        if (!doctor) throw new ForbiddenException({ code: 'DOCTOR_PROFILE_REQUIRED', message: 'An active Doctor profile is required' });
        where.orderedByUserId = actor.userId;
      } else if (actor.role === UserRole.LAB_TECHNICIAN) {
        if (query.patientId) where.patientId = query.patientId;
      } else if (actor.role === UserRole.RECEPTIONIST) {
        const intakeStatuses: LabOrderStatus[] = [LabOrderStatus.ORDERED, LabOrderStatus.SAMPLE_COLLECTED];
        where.status = query.status
          ? intakeStatuses.includes(query.status as LabOrderStatus) ? query.status as LabOrderStatus : { in: [] }
          : { in: intakeStatuses };
      }
      if (query.appointmentId) where.appointmentId = query.appointmentId;
      if (query.status && actor.role !== UserRole.RECEPTIONIST) where.status = query.status as LabOrderStatus;
      const [total, items] = await Promise.all([
        this.prisma.labOrder.count({ where }),
        this.prisma.labOrder.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          include: {
            tests: {
              orderBy: { lineNumber: 'asc' },
              include: {
                labTest: true,
                results: actor.role === UserRole.LAB_TECHNICIAN
                 ? { orderBy: { revision: 'desc' }, take: 1, include: { observations: true, attachments: { select: { id: true, labResultId: true, originalFileName: true, mimeType: true, createdAt: true } } } }
                 : actor.role === UserRole.RECEPTIONIST
                   ? { where: { id: { in: [] } } }
                   : { where: { status: LabResultStatus.APPROVED, successors: { none: {} } }, include: { observations: true, attachments: { select: { id: true, labResultId: true, originalFileName: true, mimeType: true, createdAt: true } } } },
              },
            },
          },
        }),
      ]);
      return { items, page: query.page, pageSize: query.pageSize, total };
    });
  }

  async get(actor: AuthenticatedActor, id: string, ip: string, requestId: string) {
    if (actor.role !== UserRole.DOCTOR && actor.role !== UserRole.LAB_TECHNICIAN && actor.role !== UserRole.PATIENT) {
      throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'This role cannot access laboratory orders' });
    }
    const hospitalId = this.target(actor);
    return this.tenantContext.runAsHospital(actor, hospitalId, ip, requestId, async () => {
      const order = await this.prisma.labOrder.findFirst({
        where: { id },
        include: {
          appointment: { select: { doctorId: true } },
          tests: {
            orderBy: { lineNumber: 'asc' },
            include: {
              labTest: true,
              results: actor.role === UserRole.LAB_TECHNICIAN
                ? { orderBy: { revision: 'desc' }, include: { observations: true } }
                : actor.role === UserRole.DOCTOR || actor.role === UserRole.PATIENT
                  ? { where: { status: LabResultStatus.APPROVED, successors: { none: {} } }, include: { observations: true } }
                  : { where: { status: LabResultStatus.APPROVED, successors: { none: {} } }, include: { observations: false } },
            },
          },
        },
      });
      if (!order) throw new NotFoundException({ code: 'LAB_ORDER_NOT_FOUND', message: 'Laboratory order was not found' });
      const patient = await this.prisma.patient.findFirst({ where: { id: order.patientId }, select: { userId: true } });
      if (!patient) throw new NotFoundException({ code: 'PATIENT_NOT_FOUND', message: 'The laboratory order patient was not found' });
      let doctorId: string | undefined;
      if (actor.role === UserRole.DOCTOR) {
        const doctor = await this.prisma.doctor.findFirst({ where: { userId: actor.userId, isActive: true }, select: { id: true } });
        doctorId = doctor?.id;
      }
      this.assertOrderScope(actor, { ...order, patient }, doctorId);
      return order;
    });
  }

  async cancel(actor: AuthenticatedActor, id: string, ip: string, requestId: string) {
    if (actor.role !== UserRole.DOCTOR) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only the ordering Doctor may cancel a laboratory order' });
    const hospitalId = this.target(actor);
    return this.tenantContext.runAsHospital(actor, hospitalId, ip, requestId, () =>
      this.prisma.withWriteContext({ userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId, role: actor.role, clientIp: ip, requestId }, async (tx) => {
        const order = await tx.labOrder.findFirst({ where: { id }, select: { id: true, orderedByUserId: true, status: true, sampleCollectedAt: true } });
        if (!order) throw new NotFoundException({ code: 'LAB_ORDER_NOT_FOUND', message: 'Laboratory order was not found' });
        if (order.orderedByUserId !== actor.userId) throw new ForbiddenException({ code: 'LAB_ORDER_ACCESS_DENIED', message: 'Only the ordering Doctor may cancel this laboratory order' });
        if (order.status !== LabOrderStatus.ORDERED || order.sampleCollectedAt) throw new ConflictException({ code: 'LAB_ORDER_NOT_CANCELLABLE', message: 'The laboratory order cannot be cancelled after sample collection or result entry' });
        await tx.labOrder.update({ where: { id }, data: { status: LabOrderStatus.CANCELLED } });
        await tx.auditLog.create({ data: { hospitalId, actorUserId: actor.userId, action: 'UPDATE', targetType: 'LabOrder', targetId: id, ipAddress: ip, requestId, occurredAt: new Date() } });
        return tx.labOrder.findFirst({ where: { id } });
      }),
    );
  }

  async history(actor: AuthenticatedActor, id: string, ip: string, requestId: string) {
    await this.get(actor, id, ip, requestId);
    const hospitalId = this.target(actor);
    return this.tenantContext.runAsHospital(actor, hospitalId, ip, requestId, async () => {
      const testIds = await this.prisma.labOrderTest.findMany({ where: { labOrderId: id }, select: { id: true } });
      const [resultIds, attachmentIds, tests, results] = await Promise.all([
        this.prisma.labResult.findMany({ where: { orderTest: { labOrderId: id } }, select: { id: true } }),
        this.prisma.labReportAttachment.findMany({ where: { result: { orderTest: { labOrderId: id } } }, select: { id: true } }),
        this.prisma.labOrderTest.findMany({
          where: { labOrderId: id },
          orderBy: { lineNumber: 'asc' },
          include: {
            labTest: true,
            results: actor.role === UserRole.LAB_TECHNICIAN
              ? { orderBy: { revision: 'asc' }, include: { observations: true, successors: { select: { id: true } } } }
              : actor.role === UserRole.DOCTOR || actor.role === UserRole.PATIENT
                ? { where: { status: LabResultStatus.APPROVED }, orderBy: { revision: 'asc' }, include: { observations: true, successors: { select: { id: true } } } }
                : { where: { status: LabResultStatus.APPROVED }, orderBy: { revision: 'asc' }, include: { observations: false, successors: { select: { id: true } } } },
          },
        }),
        actor.role === UserRole.LAB_TECHNICIAN
          ? this.prisma.labReportAttachment.findMany({
            where: { result: { orderTest: { labOrderId: id } } },
            select: { id: true, labResultId: true, originalFileName: true, mimeType: true, byteSize: true, createdAt: true },
          })
          : actor.role === UserRole.DOCTOR || actor.role === UserRole.PATIENT
            ? this.prisma.labReportAttachment.findMany({
              where: { result: { orderTest: { labOrderId: id }, status: LabResultStatus.APPROVED, successors: { none: {} } } },
              select: { id: true, labResultId: true, originalFileName: true, mimeType: true, byteSize: true, createdAt: true },
            })
            : Promise.resolve([]),
      ]);
      const audit = await this.prisma.auditLog.findMany({
        where: {
          targetType: { in: ['LabOrder', 'LabOrderTest', 'LabResult', 'LabReportAttachment'] },
          OR: [{ targetId: id }, { targetId: { in: [
            ...testIds.map((row) => row.id),
            ...resultIds.map((row) => row.id),
            ...attachmentIds.map((row) => row.id),
          ] } }],
        },
        orderBy: { occurredAt: 'asc' },
      });
      if (actor.role === UserRole.RECEPTIONIST) {
        for (const test of tests) test.results = [];
      }
      for (const test of tests) {
        test.results = test.results.map((result) => ({
          ...result,
          isCurrent: result.status === LabResultStatus.APPROVED && result.successors.length === 0,
        }));
      }
      return { tests, results: results.map((row) => ({ id: row.id, labResultId: row.labResultId, originalFileName: row.originalFileName, mimeType: row.mimeType, byteSize: row.byteSize.toString(), createdAt: row.createdAt })), audit };
    });
  }

  async uploadReport(actor: AuthenticatedActor, resultId: string, file: Express.Multer.File | undefined, ip: string, requestId: string) {
    if (actor.role !== UserRole.LAB_TECHNICIAN) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only Lab Technicians may upload laboratory reports' });
    if (!file) throw new BadRequestException({ code: 'REPORT_FILE_REQUIRED', message: 'A PDF report file is required' });
    const validated = validateLabReportFile(file);
    const hospitalId = this.target(actor);
    return this.tenantContext.runAsHospital(actor, hospitalId, ip, requestId, () =>
      this.prisma.withWriteContext({ userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId, role: actor.role, clientIp: ip, requestId }, async (tx) => {
        const result = await tx.labResult.findFirst({ where: { id: resultId }, include: { orderTest: { include: { order: true } } } });
        if (!result) throw new NotFoundException({ code: 'LAB_RESULT_NOT_FOUND', message: 'Laboratory result was not found' });
        if (result.uploadedByUserId !== actor.userId) throw new ForbiddenException({ code: 'LAB_RESULT_ACCESS_DENIED', message: 'Only the result uploader may attach a laboratory report' });
        const latest = await tx.labResult.findFirst({ where: { orderTestId: result.orderTestId }, orderBy: { revision: 'desc' }, select: { id: true } });
        if (result.status === LabResultStatus.APPROVED || latest?.id !== result.id) throw new ConflictException({ code: 'LAB_RESULT_TERMINAL', message: 'Reports can only be attached to the current unapproved result revision' });
        const key = `lab-reports/${hospitalId}/${result.id}/${randomUUID()}.pdf`;
        await this.storage.put(key, file.buffer, 'application/pdf');
        let attachment;
        try {
          attachment = await tx.labReportAttachment.create({ data: { hospitalId, labResultId: result.id, uploadedByUserId: actor.userId, storageKey: key, originalFileName: validated.originalFileName, mimeType: 'application/pdf', byteSize: BigInt(validated.byteSize), sha256Hex: validated.sha256Hex } });
        } catch (error) {
          await this.storage.remove(key).catch(() => undefined);
          throw error;
        }
        await tx.auditLog.create({ data: { hospitalId, actorUserId: actor.userId, action: 'CREATE', targetType: 'LabReportAttachment', targetId: attachment.id, ipAddress: ip, requestId, occurredAt: new Date() } });
        return { id: attachment.id, originalFileName: attachment.originalFileName, mimeType: attachment.mimeType, byteSize: attachment.byteSize.toString() };
      }),
    );
  }

  async downloadLatestReport(actor: AuthenticatedActor, resultId: string, ip: string, requestId: string) {
    if (actor.role !== UserRole.DOCTOR && actor.role !== UserRole.PATIENT) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only the ordering Doctor or owning Patient may download laboratory reports' });
    const hospitalId = this.target(actor);
    return this.tenantContext.runAsHospital(actor, hospitalId, ip, requestId, async () => {
      const result = await this.prisma.labResult.findFirst({
        where: { id: resultId },
        include: { attachments: { orderBy: { createdAt: 'desc' } } },
      });
      if (!result) throw new NotFoundException({ code: 'LAB_RESULT_NOT_FOUND', message: 'Laboratory result was not found' });
      const latest = await this.prisma.labResult.findFirst({
        where: { orderTestId: result.orderTestId },
        orderBy: { revision: 'desc' },
        select: { id: true, status: true },
      });
      if (latest?.id !== result.id || latest.status !== LabResultStatus.APPROVED) {
        throw new ForbiddenException({ code: 'LAB_REPORT_NOT_CURRENT', message: 'Only the current approved laboratory report is available' });
      }
      const test = await this.prisma.labOrderTest.findFirst({ where: { id: result.orderTestId }, include: { order: true } });
      if (!test) throw new NotFoundException({ code: 'LAB_ORDER_TEST_NOT_FOUND', message: 'The laboratory order test was not found' });
      const patient = await this.prisma.patient.findFirst({ where: { id: test.patientId }, select: { userId: true } });
      if (actor.role === UserRole.PATIENT) {
        if (!patient || patient.userId !== actor.userId) throw new ForbiddenException({ code: 'PATIENT_SCOPE_DENIED', message: 'Patient may only download their own laboratory report' });
      } else if (actor.role === UserRole.DOCTOR) {
        if (test.order.orderedByUserId !== actor.userId) throw new ForbiddenException({ code: 'LAB_RESULT_ACCESS_DENIED', message: 'Only the ordering Doctor may download this laboratory report' });
      } else throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only the ordering Doctor or owning Patient may download laboratory reports' });
      const attachment = result.attachments[0];
      if (!attachment) throw new NotFoundException({ code: 'LAB_REPORT_NOT_FOUND', message: 'No PDF report is attached to this approved result' });
      const stream = await this.storage.get(attachment.storageKey);
      return { stream: stream as Readable, mimeType: attachment.mimeType, fileName: attachment.originalFileName };
    });
  }
}
