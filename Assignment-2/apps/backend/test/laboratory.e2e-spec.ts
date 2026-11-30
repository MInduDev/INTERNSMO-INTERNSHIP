import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppointmentStatus, LabOrderStatus, LabResultStatus, LabTestStatus, NotificationChannel, UserRole } from '@prisma/client';
import { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { JwtService } from '@nestjs/jwt';
import { getQueueToken } from '@nestjs/bullmq';
import request from 'supertest';
import { configureApp } from '../src/config/configure-app';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import { CLINICAL_OBJECT_STORAGE } from '../src/modules/medical-records/clinical-object-storage';
import { LaboratoryNotificationDispatcher } from '../src/modules/laboratory/laboratory-notification.dispatcher';

jest.setTimeout(60_000);

type TestUser = { id: string; hospitalId: string; role: UserRole };
type EncounterFixture = {
  hospitalId: string;
  doctor: TestUser;
  patient: TestUser;
  patientId: string;
  doctorId: string;
  appointmentId: string;
  medicalRecordId: string;
  labTestIds: string[];
};

describe('Laboratory (PostgreSQL + Redis)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;
  let hospitalId: string;
  let fixture: EncounterFixture;
  let approver: TestUser;
  let uploader: TestUser;
  let uploaderToken: string;
  let tokens: Partial<Record<UserRole, string>>;
  let approverToken: string;
  let unrelatedDoctorToken: string;
  let unrelatedPatientToken: string;
  let approvedReportOrderId: string;
  let approvedReportResultId: string;
  let notificationDispatcher: LaboratoryNotificationDispatcher;
  let emailQueue: Queue;
  let smsQueue: Queue;
  const uploadedObjects = new Map<string, Buffer>();
  const originalEnvironment = new Map<string, string | undefined>();
  const environmentKeys = [
    'CLINICAL_ENCRYPTION_KEY', 'CLINICAL_ENCRYPTION_KEY_VERSION',
    'SMTP_HOST', 'SMTP_FROM_EMAIL', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER',
  ];

  async function createUser(targetHospitalId: string, role: UserRole, approveLabReports = false): Promise<TestUser> {
    return prisma.withWriteContext({ systemJob: true }, (tx) => tx.user.create({
      data: {
        hospitalId: targetHospitalId,
        email: `lab-${role.toLowerCase()}-${randomUUID()}@example.test`,
        passwordHash: 'fixture-only-unused',
        role,
        firstName: 'Laboratory',
        lastName: 'Fixture',
        emailVerifiedAt: new Date(),
        phone: role === UserRole.PATIENT ? `+1${Math.floor(2_000_000_000 + Math.random() * 7_999_999_999)}` : undefined,
        phoneVerifiedAt: role === UserRole.PATIENT ? new Date() : undefined,
        canApproveLabReports: approveLabReports,
      },
      select: { id: true, hospitalId: true, role: true },
    }));
  }

  async function createEncounter(targetHospitalId: string): Promise<EncounterFixture> {
    const doctor = await createUser(targetHospitalId, UserRole.DOCTOR);
    const patient = await createUser(targetHospitalId, UserRole.PATIENT);
    const data = await prisma.withWriteContext({
      userId: doctor.id,
      actorHospitalId: targetHospitalId,
      hospitalId: targetHospitalId,
      role: UserRole.DOCTOR,
      clientIp: '127.0.0.1',
    }, async (tx) => {
      const department = await tx.department.create({
        data: { hospitalId: targetHospitalId, name: `Laboratory ${randomUUID()}`, code: `LAB-${randomUUID().slice(0, 8)}` },
      });
      const doctorProfile = await tx.doctor.create({
        data: { hospitalId: targetHospitalId, userId: doctor.id, specialization: 'E2E' },
      });
      const patientProfile = await tx.patient.create({ data: { hospitalId: targetHospitalId, userId: patient.id } });
      await tx.doctorDepartment.create({
        data: { hospitalId: targetHospitalId, doctorId: doctorProfile.id, departmentId: department.id },
      });
      const appointment = await tx.appointment.create({
        data: {
          hospitalId: targetHospitalId,
          doctorId: doctorProfile.id,
          patientId: patientProfile.id,
          departmentId: department.id,
          startAt: new Date(Date.now() - 30 * 60_000),
          endAt: new Date(Date.now() + 30 * 60_000),
          scheduledTimezone: 'UTC',
          startOffsetMinutes: 0,
          endOffsetMinutes: 0,
          status: AppointmentStatus.IN_PROGRESS,
          createdByUserId: doctor.id,
        },
      });
      const medicalRecord = await tx.medicalRecord.create({
        data: { hospitalId: targetHospitalId, appointmentId: appointment.id, createdByDoctorId: doctorProfile.id },
      });
      const labTests = await Promise.all([1, 2, 3].map((number) => tx.labTest.create({
        data: {
          hospitalId: targetHospitalId,
          code: `LAB-${randomUUID().slice(0, 8)}`,
          name: `Laboratory Test ${number}`,
          testType: 'E2E',
        },
      })));
      return {
        patientId: patientProfile.id,
        doctorId: doctorProfile.id,
        appointmentId: appointment.id,
        medicalRecordId: medicalRecord.id,
        labTestIds: labTests.map((test) => test.id),
      };
    });
    return { hospitalId: targetHospitalId, doctor, patient, ...data };
  }

  async function makeToken(user: TestUser): Promise<string> {
    return jwt.signAsync({
      sub: user.id,
      hospitalId: user.hospitalId,
      role: user.role,
      jti: randomUUID(),
      ver: '0',
    }, { secret: process.env.JWT_ACCESS_SECRET, expiresIn: '15m' });
  }

  function auth(userRole: UserRole): string {
    const token = tokens[userRole];
    if (!token) throw new Error(`Missing test token for ${userRole}`);
    return `Bearer ${token}`;
  }

  async function createOrder(labTestIds: string[] = [fixture.labTestIds[0]]): Promise<{ id: string; tests: Array<{ id: string }> }> {
    const response = await request(app.getHttpServer())
      .post('/api/v1/lab-orders')
      .set('Authorization', auth(UserRole.DOCTOR))
      .send({
        appointmentId: fixture.appointmentId,
        medicalRecordId: fixture.medicalRecordId,
        labTestIds,
      })
      .expect(201);
    return response.body.data;
  }

  async function processTest(orderId: string, testId: string, sampleIdentifier: string): Promise<void> {
    await request(app.getHttpServer())
      .patch(`/api/v1/lab-orders/${orderId}/collect`)
      .set('Authorization', auth(UserRole.RECEPTIONIST))
      .send({ sampleIdentifier })
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/api/v1/lab-orders/${orderId}/tests/${testId}/process`)
      .set('Authorization', auth(UserRole.LAB_TECHNICIAN))
      .expect(200);
  }

  async function enterResult(orderId: string, testId: string, initialStatus: 'DRAFT' | 'SUBMITTED' = 'DRAFT', revisionReason?: string) {
    const response = await request(app.getHttpServer())
      .patch(`/api/v1/lab-orders/${orderId}/result`)
      .set('Authorization', `Bearer ${uploaderToken}`)
      .send({
        testId,
        initialStatus,
        revisionReason,
        observations: [{ analyteCode: 'HB', analyteName: 'Hemoglobin', valueNumeric: 13.5, unit: 'g/dL' }],
      })
      .expect(200);
    expect(response.body.success).toBe(true);
    return response.body.data;
  }

  async function submitResult(orderId: string, testId: string): Promise<void> {
    await request(app.getHttpServer())
      .post(`/api/v1/lab-orders/${orderId}/tests/${testId}/results/latest/submit`)
      .set('Authorization', `Bearer ${uploaderToken}`)
      .expect(201);
  }

  async function reviewResult(orderId: string, testId: string, status: 'APPROVED' | 'REJECTED', reason?: string) {
    return request(app.getHttpServer())
      .patch(`/api/v1/lab-orders/${orderId}/tests/${testId}/results/latest/review`)
      .set('Authorization', `Bearer ${approverToken}`)
      .send({ status, reason });
  }

  async function waitForDeliveryFailure(deliveryId: string): Promise<{ status: string; attemptCount: number; failedAt: Date | null }> {
    const deadline = Date.now() + 25_000;
    while (Date.now() < deadline) {
      const delivery = await prisma.withWriteContext({ systemJob: true, hospitalId }, (tx) =>
        tx.notificationDelivery.findFirstOrThrow({ where: { hospitalId, id: deliveryId }, select: { status: true, attemptCount: true, failedAt: true } }),
      );
      if (delivery.status === 'FAILED') return delivery;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error('Laboratory notification delivery did not reach a terminal failure within the retry window');
  }

  beforeAll(async () => {
    for (const key of environmentKeys) originalEnvironment.set(key, process.env[key]);
    process.env.CLINICAL_ENCRYPTION_KEY = 'MedCore-Laboratory-E2E-only-key-not-production';
    process.env.CLINICAL_ENCRYPTION_KEY_VERSION = '1';
    process.env.SMTP_HOST = '';
    process.env.SMTP_FROM_EMAIL = '';
    process.env.TWILIO_ACCOUNT_SID = '';
    process.env.TWILIO_AUTH_TOKEN = '';
    process.env.TWILIO_FROM_NUMBER = '';

    const objectStorage = {
      put: jest.fn(async (key: string, buffer: Buffer) => { uploadedObjects.set(key, Buffer.from(buffer)); }),
      get: jest.fn(async (key: string) => {
        const content = uploadedObjects.get(key);
        if (!content) throw new Error('Test object was not found');
        return Readable.from([content]);
      }),
      remove: jest.fn(async (key: string) => { uploadedObjects.delete(key); }),
    };
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CLINICAL_OBJECT_STORAGE).useValue(objectStorage).compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    jwt = app.get(JwtService);
    notificationDispatcher = app.get(LaboratoryNotificationDispatcher);
    emailQueue = app.get<Queue>(getQueueToken('lab-report-notification-emails'));
    smsQueue = app.get<Queue>(getQueueToken('lab-report-notification-sms'));

    let hospital = await prisma.hospital.findFirst({
      where: { isPlatformTenant: false, isActive: true, slug: { startsWith: 'laboratory-e2e-' } },
      select: { id: true },
    });
    if (!hospital) {
      hospital = await prisma.withWriteContext({ systemJob: true, clientIp: '127.0.0.1', requestId: randomUUID() }, (tx) =>
        tx.hospital.create({
          data: {
            name: `Laboratory E2E ${randomUUID()}`,
            slug: `laboratory-e2e-${randomUUID()}`,
            timezone: 'Asia/Kolkata',
            isActive: true,
            isPlatformTenant: false,
          },
          select: { id: true },
        }),
      );
    }
    hospitalId = hospital.id;
    fixture = await createEncounter(hospitalId);
    uploader = await createUser(hospitalId, UserRole.LAB_TECHNICIAN, true);
    approver = await createUser(hospitalId, UserRole.LAB_TECHNICIAN, true);
    const regularTechnician = await createUser(hospitalId, UserRole.LAB_TECHNICIAN);

    const users: Partial<Record<UserRole, TestUser>> = {
      [UserRole.DOCTOR]: fixture.doctor,
      [UserRole.PATIENT]: fixture.patient,
      [UserRole.LAB_TECHNICIAN]: regularTechnician,
    };
    for (const role of Object.values(UserRole).filter((candidate) => candidate !== UserRole.SYSTEM)) {
      if (role === UserRole.SUPER_ADMIN) {
        const platformHospital = await prisma.withWriteContext({ systemJob: true }, (tx) =>
          tx.hospital.findFirst({ where: { isPlatformTenant: true }, select: { id: true } }),
        );
        if (!platformHospital) throw new Error('A platform hospital is required for the Super Admin RBAC fixture');
        users[role] = await createUser(platformHospital.id, role);
      } else if (!users[role]) {
        users[role] = await createUser(hospitalId, role);
      }
    }
    tokens = {};
    for (const role of Object.values(UserRole).filter((candidate) => candidate !== UserRole.SYSTEM)) tokens[role] = await makeToken(users[role]!);
    uploaderToken = await makeToken(uploader);
    approverToken = await makeToken(approver);
    const unrelatedDoctor = await createUser(hospitalId, UserRole.DOCTOR);
    const unrelatedPatient = await createUser(hospitalId, UserRole.PATIENT);
    await prisma.withWriteContext({ systemJob: true, hospitalId }, async (tx) => {
      await tx.doctor.create({ data: { hospitalId, userId: unrelatedDoctor.id, specialization: 'E2E unrelated Doctor' } });
      await tx.patient.create({ data: { hospitalId, userId: unrelatedPatient.id } });
    });
    unrelatedDoctorToken = await makeToken(unrelatedDoctor);
    unrelatedPatientToken = await makeToken(unrelatedPatient);
  });

  afterAll(async () => {
    if (emailQueue) await emailQueue.close();
    if (smsQueue) await smsQueue.close();
    if (app) await app.close();
    for (const [key, value] of originalEnvironment) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('creates encounter-linked multi-test orders and rejects invalid patient/encounter context', async () => {
    const order = await createOrder(fixture.labTestIds.slice(0, 2));
    expect(order.tests).toHaveLength(2);
    expect(await prisma.labOrder.findFirst({ where: { id: order.id, hospitalId, patientId: fixture.patientId, appointmentId: fixture.appointmentId } })).not.toBeNull();
    await request(app.getHttpServer())
      .post('/api/v1/lab-orders')
      .set('Authorization', auth(UserRole.DOCTOR))
      .send({ appointmentId: randomUUID(), medicalRecordId: fixture.medicalRecordId, labTestIds: [fixture.labTestIds[0]] })
      .expect(404);
    await request(app.getHttpServer())
      .post('/api/v1/lab-orders')
      .set('Authorization', auth(UserRole.DOCTOR))
      .send({ appointmentId: fixture.appointmentId, medicalRecordId: randomUUID(), labTestIds: [fixture.labTestIds[0]] })
      .expect(404);
    await expect(prisma.withWriteContext({ systemJob: true, hospitalId }, (tx) => tx.labOrder.create({
      data: {
        hospitalId,
        medicalRecordId: fixture.medicalRecordId,
        appointmentId: fixture.appointmentId,
        patientId: randomUUID(),
        orderedByUserId: fixture.doctor.id,
        status: 'ORDERED',
      },
    }))).rejects.toThrow();
  });

  it('enforces clinical visibility, latest-only report downloads, correction history and approval notifications', async () => {
    const order = await createOrder([fixture.labTestIds[0]]);
    const testId = order.tests[0].id;
    await processTest(order.id, testId, `LAB-${randomUUID()}`);
    const first = await enterResult(order.id, testId, 'DRAFT');
    const report = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n');
    const firstAttachment = await request(app.getHttpServer())
      .post(`/api/v1/lab-results/${first.id}/attachments`)
      .set('Authorization', `Bearer ${uploaderToken}`)
      .attach('file', report, { filename: 'report.pdf', contentType: 'application/pdf' })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/v1/lab-results/${first.id}/attachments`)
      .set('Authorization', `Bearer ${uploaderToken}`)
      .attach('file', Buffer.from('not a pdf'), { filename: 'report.txt', contentType: 'text/plain' })
      .expect(400);
    await request(app.getHttpServer())
      .post(`/api/v1/lab-results/${first.id}/attachments`)
      .set('Authorization', auth(UserRole.DOCTOR))
      .attach('file', report, { filename: 'unauthorized.pdf', contentType: 'application/pdf' })
      .expect(403);
    await request(app.getHttpServer())
      .post(`/api/v1/lab-results/${first.id}/attachments`)
      .set('Authorization', `Bearer ${approverToken}`)
      .attach('file', report, { filename: 'other-tech.pdf', contentType: 'application/pdf' })
      .expect(403);

    for (const role of [UserRole.DOCTOR, UserRole.PATIENT]) {
      await request(app.getHttpServer()).get(`/api/v1/lab-orders/${order.id}`)
        .set('Authorization', auth(role))
        .expect(200)
        .expect((response) => expect(response.body.data.tests[0].results).toHaveLength(0));
      await request(app.getHttpServer()).get('/api/v1/lab-orders')
        .set('Authorization', auth(role))
        .expect(200)
        .expect((response) => expect(response.body.data.items.find((item: { id: string }) => item.id === order.id).tests[0].results).toHaveLength(0));
    }

    await submitResult(order.id, testId);
    const selfApproval = await request(app.getHttpServer())
      .patch(`/api/v1/lab-orders/${order.id}/tests/${testId}/results/latest/review`)
      .set('Authorization', `Bearer ${uploaderToken}`)
      .send({ status: 'APPROVED' })
      .expect(403);
    expect(selfApproval.body.error.code).toBe('LAB_APPROVER_MUST_DIFFER');
    await request(app.getHttpServer())
      .patch(`/api/v1/lab-orders/${order.id}/tests/${testId}/results/latest/review`)
      .set('Authorization', auth(UserRole.LAB_TECHNICIAN))
      .send({ status: 'APPROVED' })
      .expect(403);
    await request(app.getHttpServer())
      .patch(`/api/v1/lab-orders/${order.id}/tests/${testId}/results/latest/review`)
      .set('Authorization', auth(UserRole.DOCTOR))
      .send({ status: 'APPROVED' })
      .expect(403);
    expect((await reviewResult(order.id, testId, 'APPROVED')).status).toBe(200);
    for (const role of [UserRole.DOCTOR, UserRole.PATIENT]) {
      await request(app.getHttpServer()).get('/api/v1/lab-orders')
        .set('Authorization', auth(role))
        .expect(200)
        .expect((response) => expect(response.body.data.items.find((item: { id: string }) => item.id === order.id).tests[0].results.map((result: { id: string }) => result.id)).toEqual([first.id]));
    }
    await request(app.getHttpServer()).get(`/api/v1/lab-results/${first.id}/report`)
      .set('Authorization', auth(UserRole.PATIENT))
      .expect(200)
      .expect('Cache-Control', 'private, no-store');

    const notifications = await prisma.notification.findMany({
      where: { hospitalId, labResultId: first.id },
      include: { deliveries: true },
    });
    expect(notifications).toHaveLength(2);
    expect(notifications.every((notification) => notification.eventType === 'LAB_RESULT_APPROVED')).toBe(true);
    expect(notifications.some((notification) => notification.deliveries.some((delivery) => delivery.channel === NotificationChannel.EMAIL))).toBe(true);
    expect(notifications.some((notification) => notification.deliveries.some((delivery) => delivery.channel === NotificationChannel.SMS))).toBe(true);
    await notificationDispatcher.dispatchPending();
    const emailDelivery = notifications.flatMap((notification) => notification.deliveries).find((delivery) => delivery.channel === NotificationChannel.EMAIL);
    expect(emailDelivery).toBeDefined();
    expect(await emailQueue.getJob(emailDelivery!.id)).not.toBeNull();
    const smsDelivery = notifications.flatMap((notification) => notification.deliveries).find((delivery) => delivery.channel === NotificationChannel.SMS);
    expect(smsDelivery).toBeDefined();
    expect(await smsQueue.getJob(smsDelivery!.id)).not.toBeNull();
    const [emailFailure, smsFailure] = await Promise.all([
      waitForDeliveryFailure(emailDelivery!.id),
      waitForDeliveryFailure(smsDelivery!.id),
    ]);
    expect(emailFailure).toMatchObject({ status: 'FAILED', attemptCount: 5 });
    expect(emailFailure.failedAt).not.toBeNull();
    expect(smsFailure).toMatchObject({ status: 'FAILED', attemptCount: 5 });
    expect(smsFailure.failedAt).not.toBeNull();

    const history = await request(app.getHttpServer()).get(`/api/v1/lab-orders/${order.id}/history`)
      .set('Authorization', auth(UserRole.PATIENT))
      .expect(200);
    expect(history.body.data.tests[0].results).toMatchObject([{ id: first.id, isCurrent: true }]);

    const revisionTwo = await enterResult(order.id, testId, 'DRAFT', 'Correction after approval');
    await request(app.getHttpServer()).get(`/api/v1/lab-results/${first.id}/report`)
      .set('Authorization', auth(UserRole.DOCTOR))
      .expect(403);
    for (const role of [UserRole.DOCTOR, UserRole.PATIENT]) {
      await request(app.getHttpServer()).get(`/api/v1/lab-orders/${order.id}`)
        .set('Authorization', auth(role))
        .expect(200)
        .expect((response) => expect(response.body.data.tests[0].results).toHaveLength(0));
      await request(app.getHttpServer()).get('/api/v1/lab-orders')
        .set('Authorization', auth(role))
        .expect(200)
        .expect((response) => expect(response.body.data.items.find((item: { id: string }) => item.id === order.id).tests[0].results).toHaveLength(0));
    }

    await submitResult(order.id, testId);
    const missingRejectionReason = await reviewResult(order.id, testId, 'REJECTED');
    expect(missingRejectionReason.status).toBe(400);
    expect(missingRejectionReason.body.error.code).toBe('REJECTION_REASON_REQUIRED');
    expect((await reviewResult(order.id, testId, 'REJECTED', 'Incorrect result value')).status).toBe(200);
    await request(app.getHttpServer()).get(`/api/v1/lab-orders/${order.id}`)
      .set('Authorization', auth(UserRole.PATIENT))
      .expect(200)
      .expect((response) => expect(response.body.data.tests[0].results).toHaveLength(0));

    const revisionThree = await enterResult(order.id, testId, 'DRAFT', 'Corrected rejected result');
    const currentAttachment = await request(app.getHttpServer())
      .post(`/api/v1/lab-results/${revisionThree.id}/attachments`)
      .set('Authorization', `Bearer ${uploaderToken}`)
      .attach('file', report, { filename: 'corrected.pdf', contentType: 'application/pdf' })
      .expect(201);
    await submitResult(order.id, testId);
    expect((await reviewResult(order.id, testId, 'APPROVED')).status).toBe(200);
    approvedReportOrderId = order.id;
    approvedReportResultId = revisionThree.id;

    await request(app.getHttpServer()).get(`/api/v1/lab-results/${first.id}/report`)
      .set('Authorization', auth(UserRole.PATIENT))
      .expect(403);
    await request(app.getHttpServer()).get(`/api/v1/lab-results/${revisionThree.id}/report`)
      .set('Authorization', auth(UserRole.PATIENT))
      .expect(200);
    const visibleHistory = await request(app.getHttpServer()).get(`/api/v1/lab-orders/${order.id}/history`)
      .set('Authorization', auth(UserRole.PATIENT))
      .expect(200);
    expect(visibleHistory.body.data.tests[0].results.map((result: { id: string; isCurrent: boolean }) => [result.id, result.isCurrent])).toEqual([
      [first.id, false],
      [revisionThree.id, true],
    ]);
    expect(visibleHistory.body.data.results.map((attachment: { id: string }) => attachment.id)).toEqual([currentAttachment.body.data.id]);
    expect(visibleHistory.body.data.results.map((attachment: { id: string }) => attachment.id)).not.toContain(firstAttachment.body.data.id);

    const revisions = await prisma.labResult.findMany({
      where: { hospitalId, orderTestId: testId },
      orderBy: { revision: 'asc' },
      select: { id: true, revision: true, status: true, supersedesResultId: true },
    });
    expect(revisions).toMatchObject([
      { id: first.id, revision: 1, status: 'APPROVED', supersedesResultId: null },
      { id: revisionTwo.id, revision: 2, status: 'REJECTED', supersedesResultId: first.id },
      { id: revisionThree.id, revision: 3, status: 'APPROVED', supersedesResultId: revisionTwo.id },
    ]);
    expect(revisions[revisions.length - 1]?.supersedesResultId).toBe(revisionTwo.id);
    const audit = await prisma.auditLog.findMany({
      where: { hospitalId, targetType: { in: ['LabOrder', 'LabOrderTest', 'LabResult', 'LabReportAttachment'] }, targetId: { in: [order.id, testId, first.id, revisionTwo.id, revisionThree.id] } },
    });
    expect(audit.length).toBeGreaterThanOrEqual(7);
    await expect(prisma.withWriteContext({ systemJob: true, hospitalId }, (tx) =>
      tx.labResultObservation.updateMany({ where: { labResultId: first.id }, data: { analyteName: 'tampered' } }),
    )).rejects.toThrow();
    await expect(prisma.withWriteContext({ systemJob: true, hospitalId }, (tx) =>
      tx.labResult.delete({ where: { hospitalId_id: { hospitalId, id: first.id } } }),
    )).rejects.toThrow();
    await expect(prisma.withWriteContext({ systemJob: true, hospitalId }, (tx) =>
      tx.labReportAttachment.delete({ where: { hospitalId_id: { hospitalId, id: firstAttachment.body.data.id } } }),
    )).rejects.toThrow();
  });

  it('serializes competing revisions, reviews, sample identifiers and processing transitions in PostgreSQL', async () => {
    const order = await createOrder(fixture.labTestIds.slice(1, 3));
    const [reviewTest, revisionTest] = order.tests;
    await request(app.getHttpServer())
      .patch(`/api/v1/lab-orders/${order.id}/collect`)
      .set('Authorization', auth(UserRole.RECEPTIONIST))
      .send({ sampleIdentifier: `LAB-${randomUUID()}` })
      .expect(200);
    for (const test of [reviewTest, revisionTest]) {
      await request(app.getHttpServer())
        .patch(`/api/v1/lab-orders/${order.id}/tests/${test.id}/process`)
        .set('Authorization', auth(UserRole.LAB_TECHNICIAN))
        .expect(200);
    }

    const submitted = await enterResult(order.id, reviewTest.id, 'SUBMITTED');
    const reviewResponses = await Promise.all([
      reviewResult(order.id, reviewTest.id, 'APPROVED'),
      reviewResult(order.id, reviewTest.id, 'REJECTED', 'Concurrent review rejection'),
    ]);
    expect(reviewResponses.map((response) => response.status).sort()).toEqual([200, 409]);
    const afterReview = await prisma.withWriteContext({ systemJob: true, hospitalId }, (tx) =>
      tx.labResult.findFirstOrThrow({ where: { hospitalId, id: submitted.id } }),
    );
    expect(['APPROVED', 'REJECTED']).toContain(afterReview.status);

    const revisionBase = await enterResult(order.id, revisionTest.id, 'SUBMITTED');
    expect((await reviewResult(order.id, revisionTest.id, 'APPROVED')).status).toBe(200);
    const revisionResponses = await Promise.all([
      request(app.getHttpServer()).patch(`/api/v1/lab-orders/${order.id}/result`)
        .set('Authorization', auth(UserRole.LAB_TECHNICIAN))
        .send({ testId: revisionTest.id, revisionReason: 'Concurrent revision A', observations: [{ analyteCode: 'HB', analyteName: 'Hemoglobin', valueNumeric: 13.6 }] }),
      request(app.getHttpServer()).patch(`/api/v1/lab-orders/${order.id}/result`)
        .set('Authorization', auth(UserRole.LAB_TECHNICIAN))
        .send({ testId: revisionTest.id, revisionReason: 'Concurrent revision B', observations: [{ analyteCode: 'HB', analyteName: 'Hemoglobin', valueNumeric: 13.7 }] }),
    ]);
    expect(revisionResponses.map((response) => response.status).sort()).toEqual([200, 409]);
    const revisionRows = await prisma.withWriteContext({ systemJob: true, hospitalId }, (tx) =>
      tx.labResult.findMany({ where: { orderTestId: revisionTest.id }, orderBy: { revision: 'asc' } }),
    );
    expect(revisionRows.map((row) => row.revision)).toEqual([1, 2]);
    expect(revisionRows[1].supersedesResultId).toBe(revisionBase.id);
    expect(revisionRows.map((row) => row.status)).toEqual([LabResultStatus.APPROVED, LabResultStatus.DRAFT]);

    const duplicateOne = await createOrder([fixture.labTestIds[0]]);
    const duplicateTwo = await createOrder([fixture.labTestIds[0]]);
    const specimenId = `LAB-DUP-${randomUUID()}`;
    const sampleResponses = await Promise.all([
      request(app.getHttpServer()).patch(`/api/v1/lab-orders/${duplicateOne.id}/collect`)
        .set('Authorization', auth(UserRole.RECEPTIONIST)).send({ sampleIdentifier: specimenId }),
      request(app.getHttpServer()).patch(`/api/v1/lab-orders/${duplicateTwo.id}/collect`)
        .set('Authorization', auth(UserRole.LAB_TECHNICIAN)).send({ sampleIdentifier: specimenId }),
    ]);
    expect(sampleResponses.map((response) => response.status).sort()).toEqual([200, 409]);
    const sampleOrders = await prisma.withWriteContext({ systemJob: true, hospitalId }, (tx) =>
      tx.labOrder.findMany({
        where: { hospitalId, id: { in: [duplicateOne.id, duplicateTwo.id] } },
        select: { id: true, sampleIdentifier: true, sampleCollectedAt: true, status: true },
      }),
    );
    expect(sampleOrders.filter((order) => order.sampleIdentifier === specimenId)).toHaveLength(1);
    expect(sampleOrders.filter((order) => order.status === LabOrderStatus.ORDERED && order.sampleCollectedAt === null)).toHaveLength(1);

    const transitionOrder = await createOrder([fixture.labTestIds[0]]);
    const transitionTestId = transitionOrder.tests[0].id;
    await request(app.getHttpServer()).patch(`/api/v1/lab-orders/${transitionOrder.id}/collect`)
      .set('Authorization', auth(UserRole.LAB_TECHNICIAN))
      .send({ sampleIdentifier: `LAB-RACE-${randomUUID()}` })
      .expect(200);
    const transitions = await Promise.all([
      request(app.getHttpServer()).patch(`/api/v1/lab-orders/${transitionOrder.id}/tests/${transitionTestId}/process`).set('Authorization', auth(UserRole.LAB_TECHNICIAN)),
      request(app.getHttpServer()).patch(`/api/v1/lab-orders/${transitionOrder.id}/tests/${transitionTestId}/process`).set('Authorization', auth(UserRole.LAB_TECHNICIAN)),
    ]);
    expect(transitions.map((response) => response.status).sort()).toEqual([200, 409]);
    const processedTest = await prisma.withWriteContext({ systemJob: true, hospitalId }, (tx) => tx.labOrderTest.findFirstOrThrow({
      where: { hospitalId, id: transitionTestId },
      select: { status: true },
    }));
    expect(processedTest.status).toBe(LabTestStatus.PROCESSING);
  });

  it('denies cross-hospital order access and applies the RBAC matrix to all nine roles', async () => {
    const crossHospital = await prisma.withWriteContext({ systemJob: true }, (tx) => tx.hospital.create({
      data: { name: `Lab isolation ${randomUUID()}`, slug: `lab-isolation-${randomUUID()}`, timezone: 'UTC' },
      select: { id: true },
    }));
    const foreign = await createEncounter(crossHospital.id);
    const foreignOrderResponse = await request(app.getHttpServer())
      .post('/api/v1/lab-orders')
      .set('Authorization', `Bearer ${await makeToken(foreign.doctor)}`)
      .send({
        appointmentId: foreign.appointmentId,
        medicalRecordId: foreign.medicalRecordId,
        labTestIds: [foreign.labTestIds[0]],
      })
      .expect(201);
    await request(app.getHttpServer()).get(`/api/v1/lab-orders/${foreignOrderResponse.body.data.id}`)
      .set('Authorization', auth(UserRole.PATIENT))
      .expect(404);
    await request(app.getHttpServer()).get(`/api/v1/lab-orders/${approvedReportOrderId}`)
      .set('Authorization', `Bearer ${unrelatedDoctorToken}`)
      .expect(403);
    await request(app.getHttpServer()).get(`/api/v1/lab-orders/${approvedReportOrderId}`)
      .set('Authorization', `Bearer ${unrelatedPatientToken}`)
      .expect(403);
    await request(app.getHttpServer()).get(`/api/v1/lab-results/${approvedReportResultId}/report`)
      .set('Authorization', `Bearer ${unrelatedDoctorToken}`)
      .expect(403);
    await request(app.getHttpServer()).get(`/api/v1/lab-results/${approvedReportResultId}/report`)
      .set('Authorization', `Bearer ${unrelatedPatientToken}`)
      .expect(403);

    const catalogueAllowed = new Set<UserRole>([UserRole.DOCTOR, UserRole.LAB_TECHNICIAN]);
    const orderReadAllowed = new Set<UserRole>([UserRole.DOCTOR, UserRole.LAB_TECHNICIAN, UserRole.PATIENT]);
    const result = await createOrder();
    await request(app.getHttpServer()).patch(`/api/v1/lab-orders/${result.id}/result`)
      .set('Authorization', auth(UserRole.LAB_TECHNICIAN))
      .send({ testId: 'not-a-uuid', observations: [] })
      .expect(400);
    for (const role of Object.values(UserRole).filter((candidate) => candidate !== UserRole.SYSTEM)) {
      const create = await request(app.getHttpServer()).post('/api/v1/lab-orders')
        .set('Authorization', auth(role))
        .send({ appointmentId: randomUUID(), medicalRecordId: randomUUID(), labTestIds: [randomUUID()] });
      expect(create.status === 404).toBe(role === UserRole.DOCTOR);
      expect(create.status === 403).toBe(role !== UserRole.DOCTOR);
      const catalogue = await request(app.getHttpServer()).get('/api/v1/lab-tests').set('Authorization', auth(role));
      expect(catalogue.status === 200).toBe(catalogueAllowed.has(role));
      const orders = await request(app.getHttpServer()).get('/api/v1/lab-orders').set('Authorization', auth(role));
      expect(orders.status === 200).toBe(orderReadAllowed.has(role));
      const detail = await request(app.getHttpServer()).get(`/api/v1/lab-orders/${result.id}`).set('Authorization', auth(role));
      expect(detail.status === 200).toBe(orderReadAllowed.has(role));
      const history = await request(app.getHttpServer()).get(`/api/v1/lab-orders/${result.id}/history`).set('Authorization', auth(role));
      expect(history.status === 200).toBe(orderReadAllowed.has(role));
      const collection = await request(app.getHttpServer()).patch(`/api/v1/lab-orders/${randomUUID()}/collect`)
        .set('Authorization', auth(role)).send({ sampleIdentifier: `LAB-RBAC-${randomUUID()}` });
      expect(collection.status === 404).toBe(role === UserRole.RECEPTIONIST || role === UserRole.LAB_TECHNICIAN);
      expect(collection.status === 403).toBe(!new Set<UserRole>([UserRole.RECEPTIONIST, UserRole.LAB_TECHNICIAN]).has(role));
      const processing = await request(app.getHttpServer()).patch(`/api/v1/lab-orders/${randomUUID()}/tests/${randomUUID()}/process`).set('Authorization', auth(role));
      expect(processing.status === 404).toBe(role === UserRole.LAB_TECHNICIAN);
      expect(processing.status === 403).toBe(role !== UserRole.LAB_TECHNICIAN);
      const writeResult = await request(app.getHttpServer()).patch(`/api/v1/lab-orders/${randomUUID()}/result`)
        .set('Authorization', auth(role)).send({ testId: randomUUID(), observations: [{ analyteCode: 'X', analyteName: 'X', valueNumeric: 1 }] });
      expect(writeResult.status === 404).toBe(role === UserRole.LAB_TECHNICIAN);
      expect(writeResult.status === 403).toBe(role !== UserRole.LAB_TECHNICIAN);
      const legacyWriteResult = await request(app.getHttpServer()).post(`/api/v1/lab-orders/${randomUUID()}/tests/${randomUUID()}/results`)
        .set('Authorization', auth(role)).send({ observations: [{ analyteCode: 'X', analyteName: 'X', valueNumeric: 1 }] });
      expect(legacyWriteResult.status === 404).toBe(role === UserRole.LAB_TECHNICIAN);
      expect(legacyWriteResult.status === 403).toBe(role !== UserRole.LAB_TECHNICIAN);
      const submit = await request(app.getHttpServer()).post(`/api/v1/lab-orders/${randomUUID()}/tests/${randomUUID()}/results/latest/submit`)
        .set('Authorization', auth(role));
      expect(submit.status === 404).toBe(role === UserRole.LAB_TECHNICIAN);
      expect(submit.status === 403).toBe(role !== UserRole.LAB_TECHNICIAN);
      const review = await request(app.getHttpServer()).patch(`/api/v1/lab-orders/${randomUUID()}/tests/${randomUUID()}/results/latest/review`)
        .set('Authorization', auth(role)).send({ status: 'APPROVED' });
      expect(review.status === 403).toBe(true);
      const upload = await request(app.getHttpServer()).post(`/api/v1/lab-results/${randomUUID()}/attachments`)
        .set('Authorization', auth(role));
      expect(upload.status === 400).toBe(role === UserRole.LAB_TECHNICIAN);
      expect(upload.status === 403).toBe(role !== UserRole.LAB_TECHNICIAN);
      const download = await request(app.getHttpServer()).get(`/api/v1/lab-results/${approvedReportResultId}/report`).set('Authorization', auth(role));
      expect(download.status === 200).toBe(role === UserRole.DOCTOR || role === UserRole.PATIENT);
      expect(download.status === 403).toBe(role !== UserRole.DOCTOR && role !== UserRole.PATIENT);
      const cancel = await request(app.getHttpServer()).patch(`/api/v1/lab-orders/${randomUUID()}/cancel`).set('Authorization', auth(role));
      expect(cancel.status === 404).toBe(role === UserRole.DOCTOR);
      expect(cancel.status === 403).toBe(role !== UserRole.DOCTOR);
    }
    await request(app.getHttpServer()).patch(`/api/v1/lab-orders/${randomUUID()}/tests/${randomUUID()}/results/latest/review`)
      .set('Authorization', auth(UserRole.LAB_TECHNICIAN))
      .send({ status: 'APPROVED' })
      .expect(403);
  });
});
