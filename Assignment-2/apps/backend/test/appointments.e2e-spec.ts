import { INestApplication } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { AppointmentReminderOutboxStatus, AppointmentStatus, UserRole } from '@prisma/client';
import { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/config/configure-app';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import { RedisService } from '../src/modules/redis/redis.service';
import { AppointmentReminderOutboxDispatcher } from '../src/modules/appointments/appointment-reminder-outbox.dispatcher';
import { CLINICAL_OBJECT_STORAGE } from '../src/modules/medical-records/clinical-object-storage';

jest.setTimeout(30_000);

describe('Appointments (PostgreSQL + Redis)', () => {
  let app: INestApplication; let prisma: PrismaService; let redis: RedisService; let jwt: JwtService;
  let hospitalId: string; let doctorUserId: string; let otherDoctorUserId: string; let receptionistId: string; let patientUserId: string; let otherPatientUserId: string; let racePatientOneUserId: string; let racePatientTwoUserId: string; let hospitalAdminId: string; let nurseUserId: string; let pharmacistUserId: string; let crossHospitalPatientId: string; let crossHospitalPatientUserId: string; let patientId: string; let otherPatientId: string; let racePatientTwoId: string;
  let doctorId: string; let otherDoctorId: string; let departmentId: string; let doctorToken: string; let otherDoctorToken: string; let receptionistToken: string; let patientToken: string; let otherPatientToken: string; let racePatientOneToken: string; let racePatientTwoToken: string; let hospitalAdminToken: string; let nurseToken: string; let pharmacistToken: string;
  let reminderEmailQueue: Queue; let reminderSmsQueue: Queue; let reminderDispatcher: AppointmentReminderOutboxDispatcher;
  const reminderJobs: Array<{ queue: Queue; id: string }> = [];
  const uploadedObjects = new Map<string, Buffer>();
  const appointmentEncryptionKey = 'MedCore-E2E-only-key-never-use-for-real-data';
  const originalClinicalEncryptionKey = process.env.CLINICAL_ENCRYPTION_KEY;
  const originalClinicalEncryptionVersion = process.env.CLINICAL_ENCRYPTION_KEY_VERSION;
  let date = '';

  async function makeToken(user: { id: string; hospitalId: string; role: UserRole }): Promise<string> {
    return jwt.signAsync({ sub: user.id, hospitalId: user.hospitalId, role: user.role, jti: randomUUID(), ver: '0' }, { secret: process.env.JWT_ACCESS_SECRET, expiresIn: '15m' });
  }
  async function createUser(role: UserRole, prefix: string): Promise<{ id: string; hospitalId: string; role: UserRole }> {
    return prisma.withWriteContext({ systemJob: true }, (tx) => tx.user.create({ data: {
      hospitalId, email: `${prefix}-${randomUUID()}@example.test`, passwordHash: 'fixture-only-unused', role,
      firstName: 'Appointment', lastName: 'Fixture', emailVerifiedAt: new Date(),
      phone: role === UserRole.PATIENT ? `+1${Math.floor(2_000_000_000 + Math.random() * 7_999_999_999)}` : undefined,
      phoneVerifiedAt: role === UserRole.PATIENT ? new Date() : undefined,
    }, select: { id: true, hospitalId: true, role: true } }));
  }
  function localDate(days: number): string {
    const d = new Date(); d.setUTCHours(12, 0, 0, 0); d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  }

  beforeAll(async () => {
    process.env.CLINICAL_ENCRYPTION_KEY = appointmentEncryptionKey;
    process.env.CLINICAL_ENCRYPTION_KEY_VERSION = '1';
    const objectStorage = {
      put: jest.fn(async (key: string, buffer: Buffer) => { uploadedObjects.set(key, Buffer.from(buffer)); }),
      get: jest.fn(async (key: string) => Readable.from([uploadedObjects.get(key)!])),
      remove: jest.fn(async (key: string) => { uploadedObjects.delete(key); }),
    };
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CLINICAL_OBJECT_STORAGE).useValue(objectStorage).compile();
    app = module.createNestApplication(); configureApp(app); await app.init();
    prisma = app.get(PrismaService); redis = app.get(RedisService); jwt = app.get(JwtService);
    reminderEmailQueue = app.get<Queue>(getQueueToken('appointment-reminder-emails'));
    reminderSmsQueue = app.get<Queue>(getQueueToken('appointment-reminder-sms'));
    reminderDispatcher = app.get(AppointmentReminderOutboxDispatcher);
    let hospital = await prisma.hospital.findFirst({ where: { isPlatformTenant: false, isActive: true, slug: { startsWith: 'appointments-e2e-' } }, select: { id: true } });
    if (!hospital) {
      hospital = await prisma.withWriteContext({ systemJob: true, clientIp: '127.0.0.1', requestId: randomUUID() }, (tx) =>
        tx.hospital.create({
          data: { name: `Appointments E2E ${randomUUID()}`, slug: `appointments-e2e-${randomUUID()}`, timezone: 'Asia/Kolkata', isActive: true, isPlatformTenant: false },
          select: { id: true },
        }),
      );
    }
    hospitalId = hospital.id; date = localDate(50 + Math.floor(Math.random() * 250));
    const doctor = await createUser(UserRole.DOCTOR, 'appointment-doctor'); doctorUserId = doctor.id;
    const otherDoctor = await createUser(UserRole.DOCTOR, 'appointment-other-doctor');
    otherDoctorUserId = otherDoctor.id;
    const receptionist = await createUser(UserRole.RECEPTIONIST, 'appointment-receptionist'); receptionistId = receptionist.id;
    const hospitalAdmin = await createUser(UserRole.HOSPITAL_ADMIN, 'appointment-hospital-admin'); hospitalAdminId = hospitalAdmin.id;
    const nurse = await createUser(UserRole.NURSE, 'appointment-nurse'); nurseUserId = nurse.id;
    const pharmacist = await createUser(UserRole.PHARMACIST, 'appointment-pharmacist'); pharmacistUserId = pharmacist.id;
    const patient = await createUser(UserRole.PATIENT, 'appointment-patient');
    const otherPatient = await createUser(UserRole.PATIENT, 'appointment-other-patient');
    const racePatientOne = await createUser(UserRole.PATIENT, 'appointment-race-one');
    const racePatientTwo = await createUser(UserRole.PATIENT, 'appointment-race-two');
    patientUserId = patient.id; otherPatientUserId = otherPatient.id; racePatientOneUserId = racePatientOne.id; racePatientTwoUserId = racePatientTwo.id;
    const crossHospital = await prisma.withWriteContext({ systemJob: true, clientIp: '127.0.0.1' }, async (tx) => {
      const hospital = await tx.hospital.create({ data: { name: `EMR Isolation ${randomUUID()}`, slug: `emr-isolation-${randomUUID()}`, timezone: 'Asia/Kolkata' }, select: { id: true } });
      const user = await tx.user.create({ data: {
        hospitalId: hospital.id, email: `emr-cross-${randomUUID()}@example.test`, passwordHash: 'fixture-only-unused',
        role: UserRole.PATIENT, firstName: 'Cross', lastName: 'Hospital',
      }, select: { id: true } });
      const patientProfile = await tx.patient.create({ data: { hospitalId: hospital.id, userId: user.id }, select: { id: true } });
      return { userId: user.id, patientId: patientProfile.id };
    });
    crossHospitalPatientId = crossHospital.patientId;
    crossHospitalPatientUserId = crossHospital.userId;
    const created = await prisma.withWriteContext({ systemJob: true }, async (tx) => {
      const department = await tx.department.create({ data: { hospitalId, name: `Appointment Fixture ${randomUUID()}` }, select: { id: true } });
      const doctorProfile = await tx.doctor.create({ data: { hospitalId, userId: doctor.id, specialization: 'General Medicine' }, select: { id: true } });
      const otherDoctorProfile = await tx.doctor.create({ data: { hospitalId, userId: otherDoctor.id, specialization: 'General Medicine' }, select: { id: true } });
      await tx.doctorDepartment.create({ data: { hospitalId, doctorId: doctorProfile.id, departmentId: department.id } });
      await tx.doctorDepartment.create({ data: { hospitalId, doctorId: otherDoctorProfile.id, departmentId: department.id } });
      const patientProfile = await tx.patient.create({ data: { hospitalId, userId: patient.id }, select: { id: true } });
      await tx.nursePatientAssignment.create({
        data: { hospitalId, nurseUserId: nurse.id, patientId: patientProfile.id, assignedByUserId: hospitalAdmin.id, reason: 'Appointments E2E fixture' },
      });
      const otherPatientProfile = await tx.patient.create({ data: { hospitalId, userId: otherPatient.id }, select: { id: true } });
      await tx.patient.create({ data: { hospitalId, userId: racePatientOne.id } });
      const racePatientTwoProfile = await tx.patient.create({ data: { hospitalId, userId: racePatientTwo.id }, select: { id: true } });
      return { departmentId: department.id, doctorId: doctorProfile.id, otherDoctorId: otherDoctorProfile.id, patientId: patientProfile.id, otherPatientId: otherPatientProfile.id, racePatientTwoId: racePatientTwoProfile.id };
    });
    departmentId = created.departmentId; doctorId = created.doctorId; otherDoctorId = created.otherDoctorId; patientId = created.patientId; otherPatientId = created.otherPatientId; racePatientTwoId = created.racePatientTwoId;
    const signatureKey = `signatures/${hospitalId}/${doctorId}.svg`;
    uploadedObjects.set(signatureKey, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="180" height="50"><text x="10" y="30">Dr Test Doctor</text></svg>'));
    await prisma.withWriteContext({ systemJob: true, hospitalId, clientIp: '127.0.0.1' }, (tx) =>
      tx.doctor.update({ where: { hospitalId_id: { hospitalId, id: doctorId } }, data: { signatureStorageKey: signatureKey } }));
    doctorToken = await makeToken(doctor); otherDoctorToken = await makeToken(otherDoctor); receptionistToken = await makeToken(receptionist); patientToken = await makeToken(patient); otherPatientToken = await makeToken(otherPatient);
    racePatientOneToken = await makeToken(racePatientOne); racePatientTwoToken = await makeToken(racePatientTwo); hospitalAdminToken = await makeToken(hospitalAdmin);
    nurseToken = await makeToken(nurse);
    pharmacistToken = await makeToken(pharmacist);
    await redis.client.set(`user:token-version:${doctor.id}`, '0');
    await redis.client.set(`user:token-version:${receptionist.id}`, '0');
    await redis.client.set(`user:token-version:${patient.id}`, '0');
    await redis.client.set(`user:token-version:${otherPatient.id}`, '0');
    await redis.client.set(`user:token-version:${racePatientOne.id}`, '0');
    await redis.client.set(`user:token-version:${racePatientTwo.id}`, '0');
    await redis.client.set(`user:token-version:${hospitalAdmin.id}`, '0');
    await redis.client.set(`user:token-version:${otherDoctor.id}`, '0');
    await redis.client.set(`user:token-version:${nurse.id}`, '0');
    await redis.client.set(`user:token-version:${pharmacist.id}`, '0');
    const target = new Date(`${date}T12:00:00.000Z`); const weekday = target.getUTCDay() || 7;
    await request(app.getHttpServer()).post('/api/v1/doctor/availability').set('Authorization', `Bearer ${doctorToken}`).send({
      departmentId, weekday, startLocalTime: '09:00:00', endLocalTime: '11:00:00', slotMinutes: 30,
      effectiveFrom: localDate(-1),
    }).expect(201);
  });

  afterAll(async () => {
    if (reminderDispatcher) await reminderDispatcher.stop();
    for (const { queue, id } of reminderJobs) {
      const job = await queue.getJob(id);
      if (job) await job.remove();
    }
    if (redis) {
      for (const userId of [doctorUserId, otherDoctorUserId, receptionistId, patientUserId, otherPatientUserId, racePatientOneUserId, racePatientTwoUserId, hospitalAdminId, nurseUserId, crossHospitalPatientUserId]) {
        let cursor = '0';
        do { const [next, keys] = await redis.client.scan(cursor, 'MATCH', `rt:${userId}:*`, 'COUNT', 100); cursor = next; if (keys.length) await redis.client.del(...keys); } while (cursor !== '0');
        await redis.client.del(`user:token-version:${userId}`);
      }
    }
    if (app) await app.close();
    if (originalClinicalEncryptionKey === undefined) delete process.env.CLINICAL_ENCRYPTION_KEY;
    else process.env.CLINICAL_ENCRYPTION_KEY = originalClinicalEncryptionKey;
    if (originalClinicalEncryptionVersion === undefined) delete process.env.CLINICAL_ENCRYPTION_KEY_VERSION;
    else process.env.CLINICAL_ENCRYPTION_KEY_VERSION = originalClinicalEncryptionVersion;
  });

  it('publishes appointment routes and request DTOs in Swagger', async () => {
    const response = await request(app.getHttpServer()).get('/api/docs-json').expect(200);
    const createAppointment = response.body.paths['/api/v1/appointments'].post;
    expect(createAppointment.requestBody.content['application/json'].schema.$ref).toContain('BookAppointmentDto');
    expect(response.body.components.schemas.BookAppointmentDto.properties.startAt.format).toBe('date-time');
    expect(response.body.paths['/api/v1/appointments/availability']).toBeDefined();
  });

  it('discovers slots, applies schedule exceptions, and rejects non-available booking requests', async () => {
    const available = await request(app.getHttpServer()).get('/api/v1/appointments/availability').set('Authorization', `Bearer ${patientToken}`).query({ doctorId, departmentId, from: date, to: date }).expect(200);
    expect(available.body.data).toHaveLength(4);
    const exceptionDate = localDate(17);
    const mine = await request(app.getHttpServer()).get('/api/v1/doctor/availability/mine').set('Authorization', `Bearer ${doctorToken}`).expect(200);
    const scheduleId = mine.body.data[0].id as string;
    await request(app.getHttpServer()).post(`/api/v1/doctor/availability/${scheduleId}/exceptions`).set('Authorization', `Bearer ${doctorToken}`).send({ exceptionDate, kind: 'CLOSED', reason: 'Fixture closure' }).expect(201);
    const closed = await request(app.getHttpServer()).get('/api/v1/appointments/availability').set('Authorization', `Bearer ${patientToken}`).query({ doctorId, departmentId, from: exceptionDate, to: exceptionDate }).expect(200);
    expect(closed.body.data).toHaveLength(0);
    const overrideDate = localDate(24);
    await request(app.getHttpServer()).post(`/api/v1/doctor/availability/${scheduleId}/exceptions`).set('Authorization', `Bearer ${doctorToken}`).send({
      exceptionDate: overrideDate, kind: 'OVERRIDE_OPEN', startLocalTime: '14:00:00', endLocalTime: '14:30:00',
    }).expect(201);
    const override = await request(app.getHttpServer()).get('/api/v1/appointments/availability').set('Authorization', `Bearer ${patientToken}`).query({ doctorId, departmentId, from: overrideDate, to: overrideDate }).expect(200);
    expect(override.body.data).toHaveLength(1);
    await request(app.getHttpServer()).post('/api/v1/appointments').set('Authorization', `Bearer ${patientToken}`).send({ doctorId, departmentId, startAt: `${date}T12:00:00.000Z`, endAt: `${date}T12:30:00.000Z` }).expect(409);
    await request(app.getHttpServer()).post('/api/v1/appointments').set('Authorization', `Bearer ${patientToken}`).send({ doctorId, departmentId, startAt: `${date}T02:30:00.000Z`, endAt: `${date}T03:00:00.000Z` }).expect(409);
  });

  it('rejects Hospital Admin appointment access without an explicit PRD grant', async () => {
    await request(app.getHttpServer()).get('/api/v1/appointments/availability').set('Authorization', `Bearer ${hospitalAdminToken}`).query({ doctorId, departmentId, from: date, to: date }).expect(403);
    await request(app.getHttpServer()).get('/api/v1/appointments').set('Authorization', `Bearer ${hospitalAdminToken}`).expect(403);
    await request(app.getHttpServer()).get(`/api/v1/appointments/${randomUUID()}`).set('Authorization', `Bearer ${hospitalAdminToken}`).expect(403);
    await request(app.getHttpServer()).post('/api/v1/appointments').set('Authorization', `Bearer ${hospitalAdminToken}`).send({}).expect(403);
    await request(app.getHttpServer()).patch(`/api/v1/appointments/${randomUUID()}/status`).set('Authorization', `Bearer ${hospitalAdminToken}`).send({ status: 'CONFIRMED' }).expect(403);
  });

  it('allows only one of two patients to book the same doctor slot concurrently', async () => {
    const slots = (await request(app.getHttpServer()).get('/api/v1/appointments/availability').set('Authorization', `Bearer ${patientToken}`).query({ doctorId, departmentId, from: date, to: date }).expect(200)).body.data as Array<{ startAt: string; endAt: string }>;
    const slot = slots[slots.length - 1];
    const payload = { doctorId, departmentId, startAt: slot.startAt, endAt: slot.endAt };
    const responses = await Promise.all([
      request(app.getHttpServer()).post('/api/v1/appointments').set('Authorization', `Bearer ${racePatientOneToken}`).send(payload),
      request(app.getHttpServer()).post('/api/v1/appointments').set('Authorization', `Bearer ${racePatientTwoToken}`).send(payload),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
  });

  it('serializes concurrent booking, enforces patient isolation, applies the approved lifecycle, and writes audit rows', async () => {
    const slots = (await request(app.getHttpServer()).get('/api/v1/appointments/availability').set('Authorization', `Bearer ${patientToken}`).query({ doctorId, departmentId, from: date, to: date }).expect(200)).body.data;
    const slot = slots[0] as { startAt: string; endAt: string };
    const payload = { doctorId, departmentId, startAt: slot.startAt, endAt: slot.endAt };
    const responses = await Promise.all([
      request(app.getHttpServer()).post('/api/v1/appointments').set('Authorization', `Bearer ${patientToken}`).send(payload),
      request(app.getHttpServer()).post('/api/v1/appointments').set('Authorization', `Bearer ${patientToken}`).send(payload),
    ]);
    expect(responses.map((r) => r.status).sort()).toEqual([201, 409]);
    const appointment = responses.find((r) => r.status === 201)!.body.data;
    expect(appointment.status).toBe(AppointmentStatus.PENDING);
    await request(app.getHttpServer()).get('/api/v1/appointments').set('Authorization', `Bearer ${patientToken}`).expect(200).expect((r) => expect(r.body.data.total).toBe(1));
    await request(app.getHttpServer()).get('/api/v1/appointments').set('Authorization', `Bearer ${patientToken}`).query({ doctorId }).expect(200).expect((r) => expect(r.body.data.total).toBe(1));
    await request(app.getHttpServer()).get('/api/v1/appointments').set('Authorization', `Bearer ${patientToken}`).query({ doctorId: otherDoctorId }).expect(200).expect((r) => expect(r.body.data.total).toBe(0));
    await request(app.getHttpServer()).get('/api/v1/appointments').set('Authorization', `Bearer ${patientToken}`).query({ patientId: otherPatientId }).expect(403);
    await request(app.getHttpServer()).get('/api/v1/appointments').set('Authorization', `Bearer ${doctorToken}`).query({ patientId }).expect(200).expect((r) => expect(r.body.data.total).toBe(1));
    await request(app.getHttpServer()).post('/api/v1/appointments').set('Authorization', `Bearer ${receptionistToken}`).send({
      doctorId: otherDoctorId, departmentId, patientId, startAt: appointment.startAt, endAt: appointment.endAt, isEmergency: true,
    }).expect(409);
    await request(app.getHttpServer()).get(`/api/v1/appointments/${appointment.id}`).set('Authorization', `Bearer ${otherPatientToken}`).expect(403);
    await request(app.getHttpServer()).get('/api/v1/appointments').set('Authorization', `Bearer ${otherPatientToken}`).expect(200).expect((r) => expect(r.body.data.total).toBe(0));
    await request(app.getHttpServer()).patch(`/api/v1/appointments/${appointment.id}/status`).set('Authorization', `Bearer ${receptionistToken}`).send({ status: 'CONFIRMED' }).expect(200);
    const notifications = await prisma.notification.findMany({
      where: { hospitalId, appointmentId: appointment.id },
      include: { deliveries: { select: { id: true, channel: true, status: true } } },
    });
    expect(notifications.map(({ eventType }) => eventType).sort()).toEqual([
      'APPOINTMENT_CONFIRMED', 'APPOINTMENT_REMINDER_1H', 'APPOINTMENT_REMINDER_24H',
    ]);
    const reminderNotifications = notifications.filter(({ eventType }) => eventType.startsWith('APPOINTMENT_REMINDER'));
    const deliveries = reminderNotifications.flatMap(({ deliveries: rows }) => rows);
    expect(deliveries).toHaveLength(4);
    expect(deliveries.every(({ status }) => status === 'QUEUED')).toBe(true);
    const outboxes = await prisma.appointmentReminderOutbox.findMany({
      where: { hospitalId, notificationDeliveryId: { in: deliveries.map(({ id }) => id) } },
      select: { id: true, notificationDeliveryId: true, dueAt: true, status: true },
    });
    expect(outboxes).toHaveLength(4);
    expect(outboxes.every(({ status }) => status === AppointmentReminderOutboxStatus.PENDING)).toBe(true);
    await prisma.withWriteContext({ systemJob: true, hospitalId }, (tx) => tx.appointmentReminderOutbox.update({
      where: { hospitalId_id: { hospitalId, id: outboxes[0].id } },
      data: { dueAt: new Date(Date.now() + 10 * 60_000), nextDispatchAt: new Date() },
    }));
    await reminderDispatcher.dispatchPending();
    const dispatchRow = outboxes[0];
    const dispatchDelivery = deliveries.find(({ id }) => id === dispatchRow.notificationDeliveryId)!;
    const queue = dispatchDelivery.channel === 'EMAIL' ? reminderEmailQueue : reminderSmsQueue;
    const waitForJob = async (): Promise<{ job: import('bullmq').Job | null; state: string | null }> => {
      const deadline = Date.now() + 5_000;
      while (Date.now() < deadline) {
        const candidate = await queue.getJob(dispatchRow.id);
        if (candidate) {
          try {
            return { job: candidate, state: await candidate.getState() };
          } catch (error) {
            if (!(error instanceof Error && /job.*not.*found/i.test(error.message))) throw error;
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      return { job: null, state: null };
    };
    let waited = await waitForJob();
    expect(waited.job).not.toBeNull();
    expect(waited.state).toBe('delayed');
    reminderJobs.push({ queue, id: dispatchRow.id });

    await prisma.withWriteContext({ systemJob: true, hospitalId }, (tx) => tx.appointmentReminderOutbox.update({
      where: { hospitalId_id: { hospitalId, id: dispatchRow.id } },
      data: { nextDispatchAt: new Date(0) },
    }));
    await reminderDispatcher.dispatchPending();
    waited = await waitForJob();
    expect(waited.job).not.toBeNull();
    const job = waited.job!;

    await job!.remove();
    await prisma.withWriteContext({ systemJob: true, hospitalId }, (tx) => tx.appointmentReminderOutbox.update({
      where: { hospitalId_id: { hospitalId, id: dispatchRow.id } },
      data: { nextDispatchAt: new Date(0) },
    }));
    const restartedDispatcher = new AppointmentReminderOutboxDispatcher(prisma, reminderEmailQueue, reminderSmsQueue);
    await restartedDispatcher.dispatchPending();
    const restarted = await waitForJob();
    expect(restarted.job).not.toBeNull();
    const outboxAudit = await prisma.auditLog.findMany({
      where: { hospitalId, targetType: 'AppointmentReminderOutbox', targetId: dispatchRow.id },
      select: { action: true, actorUserId: true },
    });
    expect(outboxAudit.some(({ action }) => action === 'CREATE')).toBe(true);
    expect(outboxAudit.some(({ action, actorUserId }) => action === 'UPDATE' && actorUserId === null)).toBe(true);
    await request(app.getHttpServer()).post('/api/v1/medical-records').set('Authorization', `Bearer ${otherDoctorToken}`).send({ appointmentId: appointment.id }).expect(403);
    const started = await request(app.getHttpServer()).patch(`/api/v1/appointments/${appointment.id}/status`).set('Authorization', `Bearer ${doctorToken}`).send({ status: 'IN_PROGRESS' }).expect(200);
    const medicalRecordId = started.body.data.medicalRecord.id as string;
    expect(await prisma.medicalRecord.findFirst({ where: { hospitalId, id: medicalRecordId, appointmentId: appointment.id } })).not.toBeNull();
    const medicine = await prisma.withWriteContext({ systemJob: true, hospitalId, clientIp: '127.0.0.1' }, async (tx) => {
      const existing = await tx.medicine.findFirst({ where: { searchName: 'e2e-test-medicine' }, select: { id: true } });
      if (existing) return existing;
      return tx.medicine.create({
        data: { hospitalId, name: 'E2E Test Medicine', searchName: 'e2e-test-medicine', form: 'TABLET', strength: '500 mg', stockUnit: 'tablets', reorderLevel: 10 },
        select: { id: true },
      });
    });
    await prisma.withWriteContext({ userId: pharmacistUserId, actorHospitalId: hospitalId, hospitalId, role: UserRole.PHARMACIST, clientIp: '127.0.0.1', requestId: randomUUID() }, async (tx) => {
      const batch = await tx.medicineBatch.create({
        data: {
          hospitalId,
          medicineId: medicine.id,
          batchNumber: `E2E-${randomUUID()}`,
          manufacturedOn: new Date('2026-01-01'),
          expiresOn: new Date('2027-12-31'),
          firstReceivedAt: new Date(),
          quantityOnHand: 0,
          quantityQuarantined: 0,
          unitCost: 1,
          mrp: 2,
        },
      });
      await tx.inventoryMovement.create({
        data: {
          hospitalId,
          batchId: batch.id,
          actorUserId: pharmacistUserId,
          movementType: 'RECEIPT',
          availableDelta: 100,
          quarantinedDelta: 0,
          reason: 'E2E inventory fixture',
          occurredAt: new Date(),
        },
      });
    });
    await request(app.getHttpServer()).get('/api/v1/medicines?search=E2E')
      .set('Authorization', `Bearer ${doctorToken}`).expect(200);
    await request(app.getHttpServer()).get('/api/v1/medicines?search=E2E')
      .set('Authorization', `Bearer ${nurseToken}`).expect(403);
    await request(app.getHttpServer()).get('/api/v1/medicines?search=E2E')
      .set('Authorization', `Bearer ${pharmacistToken}`).expect(200);
    const prescription = await request(app.getHttpServer()).post('/api/v1/prescriptions')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({
        appointmentId: appointment.id,
        medicalRecordId,
        items: [{
          medicineId: medicine.id,
          dosage: '500 mg',
          frequency: 'BD',
          durationDays: 5,
          routeOfAdministration: 'Oral',
          quantity: 10,
          quantityUnit: 'tablets',
          refillsRemaining: 1,
          specialInstructions: 'Take after food',
        }],
      }).expect(201);
    expect(prescription.body.data.status).toBe('SIGNED');
    expect(prescription.body.data.items).toHaveLength(1);
    await request(app.getHttpServer()).post('/api/v1/prescriptions')
      .set('Authorization', `Bearer ${otherDoctorToken}`)
      .send({ appointmentId: appointment.id, medicalRecordId, items: [{ medicineId: medicine.id, dosage: '500 mg', frequency: 'BD', durationDays: 5 }] }).expect(403);
    await request(app.getHttpServer()).post('/api/v1/prescriptions')
      .set('Authorization', `Bearer ${nurseToken}`)
      .send({ appointmentId: appointment.id, medicalRecordId, items: [{ medicineId: medicine.id, dosage: '500 mg', frequency: 'BD', durationDays: 5 }] }).expect(403);
    await request(app.getHttpServer()).post('/api/v1/prescriptions')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ appointmentId: appointment.id, medicalRecordId, items: [{ medicineId: medicine.id, dosage: '500 mg', frequency: 'EVERY', durationDays: 5 }] }).expect(400);
    await request(app.getHttpServer()).get(`/api/v1/prescriptions/${prescription.body.data.id}`)
      .set('Authorization', `Bearer ${patientToken}`).expect(200);
    await request(app.getHttpServer()).get(`/api/v1/prescriptions/${prescription.body.data.id}`)
      .set('Authorization', `Bearer ${otherPatientToken}`).expect(403);
    await request(app.getHttpServer()).get(`/api/v1/prescriptions/${prescription.body.data.id}/history`)
      .set('Authorization', `Bearer ${patientToken}`).expect(200);
    const prescriptionPdf = await request(app.getHttpServer()).get(`/api/v1/prescriptions/${prescription.body.data.id}/pdf`)
      .set('Authorization', `Bearer ${patientToken}`).expect(200);
    expect(prescriptionPdf.headers['content-type']).toContain('application/pdf');
    const prescriptionAudit = await prisma.auditLog.findMany({
      where: { hospitalId, targetType: 'Prescription', targetId: prescription.body.data.id },
      select: { action: true, actorUserId: true },
    });
    expect(prescriptionAudit).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: 'CREATE', actorUserId: doctorUserId }),
    ]));
    await request(app.getHttpServer()).post('/api/v1/medical-records').set('Authorization', `Bearer ${doctorToken}`).send({ appointmentId: appointment.id }).expect(409);
    const clinicalNote = await request(app.getHttpServer()).post(`/api/v1/medical-records/${medicalRecordId}/entries`)
      .set('Authorization', `Bearer ${doctorToken}`).send({ entryType: 'GENERAL_NOTE', payload: { text: 'Confidential E2E clinical note' } }).expect(201);
    const diagnosis = await request(app.getHttpServer()).post(`/api/v1/medical-records/${medicalRecordId}/entries`)
      .set('Authorization', `Bearer ${doctorToken}`).send({ entryType: 'CONFIRMED_DIAGNOSIS', payload: { diagnoses: [{ name: 'E2E hypertension', icd10Code: 'I10' }] } }).expect(201);
    const vitals = await request(app.getHttpServer()).post(`/api/v1/medical-records/${medicalRecordId}/entries`)
      .set('Authorization', `Bearer ${doctorToken}`).send({ entryType: 'VITALS', vitals: { systolicMmHg: 120, diastolicMmHg: 80, pulseBpm: 72, temperatureC: 36.8, spo2Percent: 98, heightCm: 170, weightKg: 70 } }).expect(201);
    expect(vitals.body.data.payload.bmi).toBe(24.22);
    await request(app.getHttpServer()).post(`/api/v1/medical-records/${medicalRecordId}/entries/${vitals.body.data.id}/amendments`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ targetFieldPath: 'weightKg', correctedValue: 75, reason: 'Corrected the measured weight' }).expect(201);
    await request(app.getHttpServer()).post(`/api/v1/medical-records/${medicalRecordId}/entries`)
      .set('Authorization', `Bearer ${doctorToken}`).send({
        entryType: 'ALLERGY', payload: { substance: 'Example allergen', reaction: 'Hives', severity: 'MODERATE' },
      }).expect(201);
    await request(app.getHttpServer()).post(`/api/v1/medical-records/${medicalRecordId}/entries`)
      .set('Authorization', `Bearer ${doctorToken}`).send({
        entryType: 'MEDICATION_HISTORY',
        payload: { kind: 'ADVERSE_DRUG_REACTION', drug: 'Example medicine', reaction: 'Rash', severity: 'MILD' },
      }).expect(201);
    await request(app.getHttpServer()).post(`/api/v1/medical-records/${medicalRecordId}/entries`)
      .set('Authorization', `Bearer ${doctorToken}`).send({
        entryType: 'VACCINATION',
        payload: { vaccinatedAt: '2026-10-01', vaccineName: 'Example vaccine', batchNumber: 'batch-123', nextDueDate: '2027-10-01' },
      }).expect(201);
    await request(app.getHttpServer()).post(`/api/v1/medical-records/${medicalRecordId}/entries`)
      .set('Authorization', `Bearer ${doctorToken}`).send({
        entryType: 'FAMILY_HISTORY', payload: { diabetes: true, hypertension: false, cancer: false, cardiac: true },
      }).expect(201);
    const amended = await request(app.getHttpServer()).post(`/api/v1/medical-records/${medicalRecordId}/entries/${clinicalNote.body.data.id}/amendments`)
      .set('Authorization', `Bearer ${doctorToken}`).send({ targetFieldPath: 'text', correctedValue: 'Corrected clinical note', reason: 'Corrected a transcription error' }).expect(201);
    expect(amended.body.data.sequence).toBe(1);
    const medicalHistory = await request(app.getHttpServer()).get(`/api/v1/medical-records/${patientId}`).set('Authorization', `Bearer ${doctorToken}`).expect(200);
    const record = medicalHistory.body.data.items.find((item: { id: string }) => item.id === medicalRecordId);
    expect(record.entries.find((item: { id: string }) => item.id === clinicalNote.body.data.id)).toMatchObject({
      payload: { text: 'Confidential E2E clinical note' },
      currentPayload: { text: 'Corrected clinical note' },
    });
    expect(record.entries.find((item: { id: string }) => item.id === diagnosis.body.data.id).payload.diagnoses[0].icd10Code).toBe('I10');
    expect(record.entries.find((item: { id: string }) => item.id === vitals.body.data.id).currentPayload).toMatchObject({
      weightKg: 75, bmi: 25.95,
    });
    expect(record.entries.map((item: { entryType: string }) => item.entryType)).toEqual(expect.arrayContaining([
      'ALLERGY', 'MEDICATION_HISTORY', 'VACCINATION', 'FAMILY_HISTORY',
    ]));
    expect(record.entries.find((item: { entryType: string }) => item.entryType === 'FAMILY_HISTORY').payload).toMatchObject({
      diabetes: true, hypertension: false, cancer: false, cardiac: true,
    });
    await request(app.getHttpServer()).get(`/api/v1/medical-records/${patientId}`).set('Authorization', `Bearer ${nurseToken}`).expect(200);
    await request(app.getHttpServer()).get(`/api/v1/medical-records/${patientId}`).set('Authorization', `Bearer ${patientToken}`).expect(200);
    await request(app.getHttpServer()).get(`/api/v1/medical-records/${patientId}`).set('Authorization', `Bearer ${otherPatientToken}`).expect(404);
    await request(app.getHttpServer()).get(`/api/v1/medical-records/${crossHospitalPatientId}`).set('Authorization', `Bearer ${doctorToken}`).expect(404);
    await request(app.getHttpServer()).get(`/api/v1/medical-records/${crossHospitalPatientId}`).set('Authorization', `Bearer ${nurseToken}`).expect(404);
    const encryptedDiagnosis = await prisma.medicalRecordEntry.findFirstOrThrow({
      where: { hospitalId, id: diagnosis.body.data.id }, select: { payloadCiphertext: true },
    });
    const encryptedNote = await prisma.medicalRecordEntry.findFirstOrThrow({
      where: { hospitalId, id: clinicalNote.body.data.id }, select: { payloadCiphertext: true },
    });
    expect(Buffer.from(encryptedDiagnosis.payloadCiphertext!).toString('utf8')).not.toContain('E2E hypertension');
    expect(Buffer.from(encryptedNote.payloadCiphertext!).toString('utf8')).not.toContain('Confidential E2E clinical note');
    const decrypted = await prisma.withWriteContext({ systemJob: true, hospitalId, clientIp: '127.0.0.1' }, (tx) =>
      tx.$queryRaw<Array<{ payload: string }>>`SELECT "medcore_decrypt_clinical"(${Buffer.from(encryptedDiagnosis.payloadCiphertext!)}::bytea, ${appointmentEncryptionKey}) AS "payload"`);
    expect(decrypted[0].payload).toContain('E2E hypertension');
    const attachment = await request(app.getHttpServer()).post(`/api/v1/medical-records/${medicalRecordId}/attachments`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .attach('file', Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n'), { filename: 'scan.pdf', contentType: 'application/pdf' }).expect(201);
    expect(attachment.body.data.sha256Hex).toMatch(/^[a-f0-9]{64}$/);
    const downloaded = await request(app.getHttpServer()).get(`/api/v1/medical-records/${medicalRecordId}/attachments/${attachment.body.data.id}`)
      .set('Authorization', `Bearer ${patientToken}`).expect(200);
    expect(downloaded.headers['cache-control']).toBe('private, no-store');
    await request(app.getHttpServer()).get(`/api/v1/medical-records/${medicalRecordId}/attachments/${attachment.body.data.id}`)
      .set('Authorization', `Bearer ${otherPatientToken}`).expect(404);
    const clinicalAudit = await prisma.auditLog.findMany({
      where: { hospitalId, targetType: { in: ['MedicalRecord', 'MedicalRecordEntry', 'MedicalRecordAmendment', 'MedicalRecordAttachment'] }, targetId: { in: [medicalRecordId, clinicalNote.body.data.id, diagnosis.body.data.id, attachment.body.data.id, amended.body.data.id] } },
      select: { targetType: true, action: true, actorUserId: true },
    });
    expect(clinicalAudit.length).toBeGreaterThanOrEqual(5);
    expect(clinicalAudit.every((entry) => entry.actorUserId === doctorUserId)).toBe(true);
    await expect(prisma.withWriteContext({ systemJob: true, hospitalId, clientIp: '127.0.0.1' }, (tx) =>
      tx.medicalRecord.deleteMany({ where: { id: medicalRecordId } }))).rejects.toThrow();
    await expect(prisma.withWriteContext({ systemJob: true, hospitalId, clientIp: '127.0.0.1' }, (tx) =>
      tx.medicalRecordEntry.deleteMany({ where: { id: diagnosis.body.data.id } }))).rejects.toThrow();
    await request(app.getHttpServer()).patch(`/api/v1/appointments/${appointment.id}/status`).set('Authorization', `Bearer ${doctorToken}`).send({ status: 'COMPLETED' }).expect(200);
    await request(app.getHttpServer()).patch(`/api/v1/appointments/${appointment.id}/status`).set('Authorization', `Bearer ${receptionistToken}`).send({ status: 'CONFIRMED' }).expect(409);
    const history = await request(app.getHttpServer()).get(`/api/v1/appointments/${appointment.id}/history`).set('Authorization', `Bearer ${patientToken}`).expect(200);
    expect(history.body.data.audit.length).toBeGreaterThanOrEqual(4);
    const audit = await prisma.auditLog.findMany({ where: { hospitalId, targetType: 'Appointment', targetId: appointment.id }, select: { action: true, actorUserId: true } });
    expect(audit).toHaveLength(4);
    expect(audit.every((entry) => entry.actorUserId)).toBe(true);
  });

  it('creates a record through the documented POST endpoint and rejects duplicate starts', async () => {
    const startAt = new Date(Date.now() + 60 * 86400000);
    const appointment = await request(app.getHttpServer()).post('/api/v1/appointments').set('Authorization', `Bearer ${receptionistToken}`).send({
      doctorId, departmentId, patientId: racePatientTwoId,
      startAt: startAt.toISOString(), endAt: new Date(startAt.getTime() + 30 * 60000).toISOString(), isEmergency: true,
    }).expect(201);
    await request(app.getHttpServer()).patch(`/api/v1/appointments/${appointment.body.data.id}/status`)
      .set('Authorization', `Bearer ${receptionistToken}`).send({ status: 'CONFIRMED' }).expect(200);
    const started = await request(app.getHttpServer()).post('/api/v1/medical-records')
      .set('Authorization', `Bearer ${doctorToken}`).send({ appointmentId: appointment.body.data.id }).expect(201);
    expect(started.body.data.appointmentId).toBe(appointment.body.data.id);
    expect(started.body.data.createdByDoctorId).toBe(doctorId);
    await request(app.getHttpServer()).post('/api/v1/medical-records')
      .set('Authorization', `Bearer ${doctorToken}`).send({ appointmentId: appointment.body.data.id }).expect(409);
  });

  it('allows Receptionist emergency availability bypass and cancellation, but never double-books a patient', async () => {
    const base = new Date(`${date}T12:00:00.000Z`);
    const emergencyStart = new Date(base.getTime() + 4 * 86400000 + 12 * 3600000);
    const emergencyEnd = new Date(emergencyStart.getTime() + 20 * 60000);
    const emergency = await request(app.getHttpServer()).post('/api/v1/appointments').set('Authorization', `Bearer ${receptionistToken}`).send({
      doctorId, departmentId, patientId: otherPatientId, startAt: emergencyStart.toISOString(), endAt: emergencyEnd.toISOString(), isEmergency: true,
    }).expect(201);
    expect(emergency.body.data.isEmergency).toBe(true);
    const emergencyNotification = await prisma.notification.findFirstOrThrow({
      where: { hospitalId, appointmentId: emergency.body.data.id, eventType: 'EMERGENCY_APPOINTMENT', recipientUserId: doctorUserId },
      include: { deliveries: { select: { channel: true } } },
    });
    expect(emergencyNotification.deliveries.map(({ channel }) => channel).sort()).toEqual(['IN_APP', 'SMS']);
    await request(app.getHttpServer()).post('/api/v1/appointments').set('Authorization', `Bearer ${receptionistToken}`).send({
      doctorId, departmentId, patientId: otherPatientId, startAt: emergencyStart.toISOString(), endAt: emergencyEnd.toISOString(), isEmergency: true,
    }).expect(409);
    const slots = (await request(app.getHttpServer()).get('/api/v1/appointments/availability').set('Authorization', `Bearer ${receptionistToken}`).query({ doctorId, departmentId, from: date, to: date }).expect(200)).body.data as Array<{ startAt: string; endAt: string }>;
    const nextSlot = slots[0];
    const slot = { startAt: nextSlot.startAt, endAt: nextSlot.endAt };
    const pending = await request(app.getHttpServer()).post('/api/v1/appointments').set('Authorization', `Bearer ${receptionistToken}`).send({ ...slot, doctorId, departmentId, patientId }).expect(201);
    await request(app.getHttpServer()).patch(`/api/v1/appointments/${pending.body.data.id}/status`).set('Authorization', `Bearer ${receptionistToken}`).send({ status: 'CANCELLED', cancellationReason: 'Fixture cancellation' }).expect(200);
    const cancellation = await prisma.notification.findFirstOrThrow({
      where: { hospitalId, appointmentId: pending.body.data.id, eventType: 'APPOINTMENT_CANCELLED' },
      include: { deliveries: { select: { channel: true } } },
    });
    expect(cancellation.deliveries.map(({ channel }) => channel).sort()).toEqual(['EMAIL', 'IN_APP', 'SMS']);
    await request(app.getHttpServer()).patch(`/api/v1/appointments/${pending.body.data.id}/status`)
      .set('Authorization', `Bearer ${receptionistToken}`).send({ status: 'CANCELLED' }).expect(409);
    expect(await prisma.notification.count({ where: { hospitalId, appointmentId: pending.body.data.id, eventType: 'APPOINTMENT_CANCELLED' } })).toBe(1);
    const reopened = await request(app.getHttpServer()).post('/api/v1/appointments').set('Authorization', `Bearer ${patientToken}`).send({ ...slot, doctorId, departmentId, patientId }).expect(201);
    expect(reopened.body.data.status).toBe('PENDING');
    await request(app.getHttpServer()).post('/api/v1/appointments').set('Authorization', `Bearer ${doctorToken}`).send({ ...nextSlot, doctorId, departmentId, patientId }).expect(403);
    await request(app.getHttpServer()).get('/api/v1/appointments').set('Authorization', `Bearer ${receptionistToken}`).query({ hospitalId: randomUUID() }).expect(403);
  });

  it('reschedules pending and confirmed appointments with immutable history, availability and encounter guards', async () => {
    const targetDate = new Date(`${date}T00:00:00.000Z`);
    targetDate.setUTCDate(targetDate.getUTCDate() + 7);
    const localDay = targetDate.toISOString().slice(0, 10);
    const slots = (await request(app.getHttpServer())
      .get('/api/v1/appointments/availability')
      .set('Authorization', `Bearer ${receptionistToken}`)
      .query({ doctorId, departmentId, from: localDay, to: localDay })
      .expect(200)).body.data as Array<{ startAt: string; endAt: string; timezone: string; startOffsetMinutes: number }>;
    expect(slots).toHaveLength(4);
    const [originalSlot, pendingTarget, occupiedTarget, confirmedTarget] = slots;

    const appointment = await request(app.getHttpServer())
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${receptionistToken}`)
      .send({ doctorId, departmentId, patientId, startAt: originalSlot.startAt, endAt: originalSlot.endAt })
      .expect(201);
    const appointmentId = appointment.body.data.id as string;
    await request(app.getHttpServer())
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${receptionistToken}`)
      .send({ doctorId, departmentId, patientId: otherPatientId, startAt: occupiedTarget.startAt, endAt: occupiedTarget.endAt })
      .expect(201);

    const payload = (slot: typeof pendingTarget, reason?: string) => ({
      doctorId,
      departmentId,
      startAt: slot.startAt,
      endAt: slot.endAt,
      ...(reason ? { reason } : {}),
    });
    await request(app.getHttpServer())
      .patch(`/api/v1/appointments/${appointmentId}/reschedule`)
      .set('Authorization', `Bearer ${hospitalAdminToken}`)
      .send(payload(pendingTarget))
      .expect(403);

    const pendingReschedule = await request(app.getHttpServer())
      .patch(`/api/v1/appointments/${appointmentId}/reschedule`)
      .set('Authorization', `Bearer ${receptionistToken}`)
      .send(payload(pendingTarget, 'Patient requested a new time'))
      .expect(200);
    expect(pendingReschedule.body.data).toMatchObject({
      id: appointmentId,
      startAt: pendingTarget.startAt,
      scheduledTimezone: 'Asia/Kolkata',
      status: AppointmentStatus.PENDING,
    });
    expect(pendingReschedule.body.data.startOffsetMinutes).toBe(slots[1].startOffsetMinutes);

    await request(app.getHttpServer())
      .patch(`/api/v1/appointments/${appointmentId}/reschedule`)
      .set('Authorization', `Bearer ${receptionistToken}`)
      .send(payload(occupiedTarget))
      .expect(409);

    await request(app.getHttpServer())
      .patch(`/api/v1/appointments/${appointmentId}/status`)
      .set('Authorization', `Bearer ${receptionistToken}`)
      .send({ status: 'CONFIRMED' })
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/api/v1/appointments/${appointmentId}/reschedule`)
      .set('Authorization', `Bearer ${receptionistToken}`)
      .send(payload(confirmedTarget))
      .expect(200);

    const history = await request(app.getHttpServer())
      .get(`/api/v1/appointments/${appointmentId}/history`)
      .set('Authorization', `Bearer ${receptionistToken}`)
      .expect(200);
    expect(history.body.data.reschedules).toHaveLength(2);
    expect(history.body.data.reschedules[0]).toMatchObject({
      appointmentId,
      changedByUserId: receptionistId,
      oldStartAt: originalSlot.startAt,
      newStartAt: pendingTarget.startAt,
      reason: 'Patient requested a new time',
    });
    expect(history.body.data.reschedules[1]).toMatchObject({
      oldStartAt: pendingTarget.startAt,
      newStartAt: confirmedTarget.startAt,
    });

    await request(app.getHttpServer())
      .patch(`/api/v1/appointments/${appointmentId}/status`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ status: 'IN_PROGRESS' })
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/api/v1/appointments/${appointmentId}/reschedule`)
      .set('Authorization', `Bearer ${receptionistToken}`)
      .send(payload(originalSlot))
      .expect(409)
      .expect((response) => expect(response.body.error.code).toBe('APPOINTMENT_NOT_RESCHEDULABLE'));

    const auditRows = await prisma.auditLog.findMany({
      where: { hospitalId, targetType: 'Appointment', targetId: appointmentId },
      select: { action: true, actorUserId: true },
    });
    expect(auditRows.filter((row) => row.action === 'UPDATE' && row.actorUserId === receptionistId)).toHaveLength(3);
  });

  it('serializes competing reschedules for the same doctor slot', async () => {
    const targetDate = new Date(`${date}T00:00:00.000Z`);
    targetDate.setUTCDate(targetDate.getUTCDate() + 14);
    const localDay = targetDate.toISOString().slice(0, 10);
    const slots = (await request(app.getHttpServer())
      .get('/api/v1/appointments/availability')
      .set('Authorization', `Bearer ${receptionistToken}`)
      .query({ doctorId, departmentId, from: localDay, to: localDay })
      .expect(200)).body.data as Array<{ startAt: string; endAt: string }>;
    const first = await request(app.getHttpServer())
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${receptionistToken}`)
      .send({ doctorId, departmentId, patientId, startAt: slots[0].startAt, endAt: slots[0].endAt })
      .expect(201);
    const second = await request(app.getHttpServer())
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${receptionistToken}`)
      .send({ doctorId, departmentId, patientId: otherPatientId, startAt: slots[1].startAt, endAt: slots[1].endAt })
      .expect(201);
    const target = { doctorId, departmentId, startAt: slots[2].startAt, endAt: slots[2].endAt };
    const responses = await Promise.all([
      request(app.getHttpServer()).patch(`/api/v1/appointments/${first.body.data.id}/reschedule`)
        .set('Authorization', `Bearer ${receptionistToken}`).send(target),
      request(app.getHttpServer()).patch(`/api/v1/appointments/${second.body.data.id}/reschedule`)
        .set('Authorization', `Bearer ${receptionistToken}`).send(target),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
  });
});
