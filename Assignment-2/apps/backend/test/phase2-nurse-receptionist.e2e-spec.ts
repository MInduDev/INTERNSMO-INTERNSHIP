import { INestApplication } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { AppointmentStatus, MedicalEntryType, UserRole } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { Readable } from 'node:stream';
import { Queue } from 'bullmq';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/config/configure-app';
import { CLINICAL_OBJECT_STORAGE } from '../src/modules/medical-records/clinical-object-storage';
import { PrismaService } from '../src/modules/prisma/prisma.service';

jest.setTimeout(90_000);

describe('Phase 2 Nurse and Receptionist runtime verification (PostgreSQL + Redis)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;
  let hospitalAId: string;
  let hospitalASlug: string;
  let adminToken: string;
  let adminUserId: string;
  let nurseAToken: string;
  let nurseBToken: string;
  let doctorAToken: string;
  let receptionistToken: string;
  let nurseAId: string;
  let nurseBId: string;
  let patientAId: string;
  let patientBId: string;
  let inProgressRecordId: string;
  let prescriptionId: string;
  let prescriptionItemId: string;
  const objects = new Map<string, Buffer>();
  let emailQueue: Queue;
  const originalKey = process.env.CLINICAL_ENCRYPTION_KEY;
  const originalKeyVersion = process.env.CLINICAL_ENCRYPTION_KEY_VERSION;
  const originalSmtpHost = process.env.SMTP_HOST;
  const originalSmtpFrom = process.env.SMTP_FROM_EMAIL;
  const originalTrustProxy = process.env.TRUST_PROXY_HOPS;

  beforeAll(async () => {
    process.env.TRUST_PROXY_HOPS = '1';
    process.env.CLINICAL_ENCRYPTION_KEY = 'Phase2-E2E-only-encryption-key-never-real';
    process.env.CLINICAL_ENCRYPTION_KEY_VERSION = '1';
    process.env.SMTP_HOST = 'mailpit';
    process.env.SMTP_FROM_EMAIL = 'noreply@example.test';

    const storage = {
      put: jest.fn(async (key: string, content: Buffer) => { objects.set(key, content); }),
      get: jest.fn(async (key: string) => {
        const content = objects.get(key) ?? Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><text>Signature</text></svg>');
        return Readable.from([content]);
      }),
      remove: jest.fn(async (key: string) => { objects.delete(key); }),
    };
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CLINICAL_OBJECT_STORAGE).useValue(storage)
      .compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    jwt = app.get(JwtService);
    emailQueue = app.get<Queue>(getQueueToken('emails'));

    const fixture = await prisma.withWriteContext({ systemJob: true, clientIp: '127.0.0.1', requestId: randomUUID() }, async (tx) => {
      const hospitalA = await tx.hospital.create({ data: { name: `Phase2 A ${randomUUID()}`, slug: `phase2-a-${randomUUID()}`, timezone: 'Asia/Kolkata' } });
      const hospitalB = await tx.hospital.create({ data: { name: `Phase2 B ${randomUUID()}`, slug: `phase2-b-${randomUUID()}`, timezone: 'UTC' } });
      const departmentA = await tx.department.create({ data: { hospitalId: hospitalA.id, name: 'Phase2 Department', code: `P2-${randomUUID().slice(0, 8)}` } });

      const createUser = (hospitalId: string, role: UserRole, label: string) => tx.user.create({
        data: { hospitalId, email: `${label}-${randomUUID()}@example.test`, passwordHash: 'fixture-only-unused', role, firstName: label, lastName: 'Phase2', emailVerifiedAt: new Date() },
      });
      const adminA = await createUser(hospitalA.id, UserRole.HOSPITAL_ADMIN, 'admin-a');
      const nurseA = await createUser(hospitalA.id, UserRole.NURSE, 'nurse-a');
      const nurseB = await createUser(hospitalA.id, UserRole.NURSE, 'nurse-b');
      const receptionistA = await createUser(hospitalA.id, UserRole.RECEPTIONIST, 'receptionist-a');
      const nurseForeign = await createUser(hospitalB.id, UserRole.NURSE, 'nurse-b-hospital');
      const doctorAUser = await createUser(hospitalA.id, UserRole.DOCTOR, 'doctor-a');
      const patientAUser = await createUser(hospitalA.id, UserRole.PATIENT, 'patient-a');
      const patientBUser = await createUser(hospitalB.id, UserRole.PATIENT, 'patient-b');
      const doctorA = await tx.doctor.create({ data: { hospitalId: hospitalA.id, userId: doctorAUser.id, specialization: 'Phase2', signatureStorageKey: 'signatures/phase2.svg' } });
      await tx.doctorDepartment.create({ data: { hospitalId: hospitalA.id, doctorId: doctorA.id, departmentId: departmentA.id } });
      const patientA = await tx.patient.create({ data: { hospitalId: hospitalA.id, userId: patientAUser.id } });
      const patientB = await tx.patient.create({ data: { hospitalId: hospitalB.id, userId: patientBUser.id } });
      const appointment = await tx.appointment.create({
        data: {
          hospitalId: hospitalA.id, doctorId: doctorA.id, patientId: patientA.id, departmentId: departmentA.id,
          startAt: new Date(Date.now() - 30 * 60_000), endAt: new Date(Date.now() + 30 * 60_000),
          scheduledTimezone: 'Asia/Kolkata', startOffsetMinutes: 330, endOffsetMinutes: 330,
          status: AppointmentStatus.IN_PROGRESS, createdByUserId: doctorAUser.id,
        },
      });
      await tx.$executeRaw`SELECT set_config('app.actor_user_id', ${doctorAUser.id}, true)`;
      const record = await tx.medicalRecord.create({ data: { hospitalId: hospitalA.id, appointmentId: appointment.id, createdByDoctorId: doctorA.id } });
      return { hospitalA, hospitalB, adminA, nurseA, nurseB, nurseForeign, receptionistA, doctorA, doctorAUser, patientA, patientB, record };
    });

    hospitalAId = fixture.hospitalA.id;
    hospitalASlug = fixture.hospitalA.slug;
    adminUserId = fixture.adminA.id;
    nurseAId = fixture.nurseA.id;
    nurseBId = fixture.nurseB.id;
    patientAId = fixture.patientA.id;
    patientBId = fixture.patientB.id;
    inProgressRecordId = fixture.record.id;
    objects.set('signatures/phase2.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="180" height="50"><text x="10" y="30">Phase2 Doctor</text></svg>'));

    const tokenFor = (user: { id: string; hospitalId: string; role: UserRole }) => jwt.signAsync({
      sub: user.id, hospitalId: user.hospitalId, role: user.role, jti: randomUUID(), ver: '0',
    }, { secret: process.env.JWT_ACCESS_SECRET, expiresIn: '15m' });
    adminToken = await tokenFor(fixture.adminA);
    nurseAToken = await tokenFor(fixture.nurseA);
    nurseBToken = await tokenFor(fixture.nurseB);
    receptionistToken = await tokenFor(fixture.receptionistA);
    doctorAToken = await tokenFor(fixture.doctorAUser);
  });

  afterAll(async () => {
    if (app) await app.close();
    if (originalKey === undefined) delete process.env.CLINICAL_ENCRYPTION_KEY; else process.env.CLINICAL_ENCRYPTION_KEY = originalKey;
    if (originalKeyVersion === undefined) delete process.env.CLINICAL_ENCRYPTION_KEY_VERSION; else process.env.CLINICAL_ENCRYPTION_KEY_VERSION = originalKeyVersion;
    if (originalSmtpHost === undefined) delete process.env.SMTP_HOST; else process.env.SMTP_HOST = originalSmtpHost;
    if (originalSmtpFrom === undefined) delete process.env.SMTP_FROM_EMAIL; else process.env.SMTP_FROM_EMAIL = originalSmtpFrom;
    if (originalTrustProxy === undefined) delete process.env.TRUST_PROXY_HOPS; else process.env.TRUST_PROXY_HOPS = originalTrustProxy;
  });

  it('creates, reassigns and ends Nurse assignments with tenant-safe duplicate protection', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/v1/hospitals/me/nurse-patient-assignments')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nurseUserId: nurseAId, patientId: patientAId, reason: 'Phase 2 runtime test' })
      .expect(201);
    const assignmentId = created.body.data.id as string;
    await request(app.getHttpServer())
      .post('/api/v1/hospitals/me/nurse-patient-assignments')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nurseUserId: nurseAId, patientId: patientAId })
      .expect(409);
    await request(app.getHttpServer())
      .post(`/api/v1/hospitals/me/nurse-patient-assignments/${assignmentId}/reassign`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nurseUserId: nurseBId, reason: 'Nurse reassignment test' })
      .expect(201);
    await request(app.getHttpServer())
      .get(`/api/v1/hospitals/me/nurse-assigned-patients/${patientAId}/location`)
      .set('Authorization', `Bearer ${nurseAToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/hospitals/me/nurse-assigned-patients/${patientBId}/location`)
      .set('Authorization', `Bearer ${nurseAToken}`)
      .expect(403);

    const replacement = await prisma.nursePatientAssignment.findFirstOrThrow({ where: { hospitalId: hospitalAId, nurseUserId: nurseBId, patientId: patientAId, endedAt: null } });
    const reassignmentAudit = await prisma.auditLog.findMany({
      where: {
        hospitalId: hospitalAId,
        targetType: 'NursePatientAssignment',
        targetId: { in: [assignmentId, replacement.id] },
        action: { in: ['UPDATE', 'CREATE'] },
      },
    });
    expect(reassignmentAudit).toHaveLength(3);
    const oldAssignmentAudit = reassignmentAudit.find((event) => event.targetId === assignmentId && event.action === 'UPDATE');
    const replacementAudit = reassignmentAudit.find((event) => event.targetId === replacement.id && event.action === 'CREATE');
    for (const event of [oldAssignmentAudit, replacementAudit]) {
      expect(event).toMatchObject({ hospitalId: hospitalAId, actorUserId: adminUserId });
      expect(event?.ipAddress).not.toBeNull();
      expect(isIP(String(event?.ipAddress))).toBeGreaterThan(0);
      expect(event?.occurredAt.getTime()).toBeGreaterThan(0);
    }
    await request(app.getHttpServer())
      .post(`/api/v1/hospitals/me/nurse-patient-assignments/${replacement.id}/end`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'End-of-care test' })
      .expect(201);
    expect(await prisma.nursePatientAssignment.count({ where: { hospitalId: hospitalAId, nurseUserId: nurseBId, patientId: patientAId, endedAt: null } })).toBe(0);
  });

  it('enforces active-assignment VITALS and amendment authorization across tenants', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/hospitals/me/nurse-patient-assignments')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nurseUserId: nurseAId, patientId: patientAId })
      .expect(201);

    const vitals = await request(app.getHttpServer())
      .post(`/api/v1/medical-records/${inProgressRecordId}/entries`)
      .set('Authorization', `Bearer ${nurseAToken}`)
      .send({ entryType: MedicalEntryType.VITALS, vitals: { pulseBpm: 72, temperatureC: 37.1, spo2Percent: 98 } })
      .expect(201);
    const entryId = vitals.body.data.id as string;
    await request(app.getHttpServer())
      .post(`/api/v1/medical-records/${inProgressRecordId}/entries`)
      .set('Authorization', `Bearer ${nurseBToken}`)
      .send({ entryType: MedicalEntryType.VITALS, vitals: { pulseBpm: 75 } })
      .expect(403);
    await request(app.getHttpServer())
      .post(`/api/v1/medical-records/${inProgressRecordId}/entries/${entryId}/amendments`)
      .set('Authorization', `Bearer ${nurseBToken}`)
      .send({ targetFieldPath: 'pulseBpm', correctedValue: 80, reason: 'Unauthorized amendment attempt' })
      .expect(403);
    await request(app.getHttpServer())
      .post(`/api/v1/hospitals/me/nurse-patient-assignments`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nurseUserId: nurseAId, patientId: patientAId })
      .expect(409);

    const assignment = await prisma.nursePatientAssignment.findFirstOrThrow({ where: { hospitalId: hospitalAId, nurseUserId: nurseAId, patientId: patientAId, endedAt: null } });
    await request(app.getHttpServer())
      .post(`/api/v1/hospitals/me/nurse-patient-assignments/${assignment.id}/end`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Assignment ended after entry' })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/v1/medical-records/${inProgressRecordId}/entries/${entryId}/amendments`)
      .set('Authorization', `Bearer ${nurseAToken}`)
      .send({ targetFieldPath: 'pulseBpm', correctedValue: 70, reason: 'Original Nurse correction after assignment ended' })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/v1/medical-records/${inProgressRecordId}/entries/${entryId}/amendments`)
      .set('Authorization', `Bearer ${doctorAToken}`)
      .send({ targetFieldPath: 'temperatureC', correctedValue: 36.9, reason: 'Assigned Doctor correction' })
      .expect(201);

    const amendments = await prisma.medicalRecordAmendment.findMany({ where: { hospitalId: hospitalAId, entryId } });
    expect(amendments).toHaveLength(2);
  });

  it('keeps medication administration separate and restricts corrections to the original Nurse', async () => {
    const fixture = await prisma.withWriteContext({ systemJob: true, clientIp: '127.0.0.1', requestId: randomUUID() }, async (tx) => {
      const medicine = await tx.medicine.create({ data: { hospitalId: hospitalAId, name: `Phase2 Medicine ${randomUUID().slice(0, 8)}`, searchName: 'phase2 medicine', form: 'TABLET', strength: '100 mg', stockUnit: 'tablets', reorderLevel: 5 } });
      const pharmacist = await tx.user.create({ data: { hospitalId: hospitalAId, email: `phase2-pharmacist-${randomUUID()}@example.test`, passwordHash: 'fixture-only', role: UserRole.PHARMACIST, firstName: 'Phase2', lastName: 'Pharmacist', emailVerifiedAt: new Date() } });
      const batch = await tx.medicineBatch.create({ data: { hospitalId: hospitalAId, medicineId: medicine.id, batchNumber: `P2-${randomUUID()}`, manufacturedOn: new Date('2026-01-01'), expiresOn: new Date('2027-01-01'), firstReceivedAt: new Date(), quantityOnHand: 0, quantityQuarantined: 0, unitCost: 1, mrp: 2 } });
      await tx.$executeRaw`SELECT set_config('app.actor_user_id', ${pharmacist.id}, true)`;
      await tx.inventoryMovement.create({
        data: { hospitalId: hospitalAId, batchId: batch.id, actorUserId: pharmacist.id, movementType: 'RECEIPT', availableDelta: 100, quarantinedDelta: 0, reason: 'Phase2 fixture', occurredAt: new Date() },
      });
      return medicine;
    });
    const medicine = fixture;

    await request(app.getHttpServer())
      .post('/api/v1/hospitals/me/nurse-patient-assignments')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nurseUserId: nurseAId, patientId: patientAId })
      .expect(201);

    const appointmentId = await prisma.medicalRecord.findFirstOrThrow({ where: { hospitalId: hospitalAId, id: inProgressRecordId }, select: { appointmentId: true } });
    const prescription = await request(app.getHttpServer())
      .post('/api/v1/prescriptions')
      .set('Authorization', `Bearer ${doctorAToken}`)
      .send({ appointmentId: appointmentId.appointmentId, medicalRecordId: inProgressRecordId, items: [{ medicineId: medicine.id, dosage: '100 mg', frequency: 'BD', durationDays: 3, quantity: 6, quantityUnit: 'tablets' }] })
      .expect(201);
    prescriptionId = prescription.body.data.id as string;
    prescriptionItemId = prescription.body.data.items[0].id as string;

    const administration = await request(app.getHttpServer())
      .post('/api/v1/prescriptions/administrations')
      .set('Authorization', `Bearer ${nurseAToken}`)
      .send({ prescriptionId, prescriptionItemId, patientId: patientAId, status: 'NOT_GIVEN', reason: 'Patient refused' })
      .expect(201);
    const administrationId = administration.body.data.id as string;
    expect(await prisma.medicationAdministration.count({ where: { hospitalId: hospitalAId, prescriptionItemId } })).toBe(1);

    await request(app.getHttpServer())
      .post(`/api/v1/prescriptions/administrations/${administrationId}/corrections`)
      .set('Authorization', `Bearer ${nurseBToken}`)
      .send({ status: 'GIVEN', correctionReason: 'Wrong signer attempt' })
      .expect(403);
    await request(app.getHttpServer())
      .post(`/api/v1/prescriptions/administrations/${administrationId}/corrections`)
      .set('Authorization', `Bearer ${nurseAToken}`)
      .send({ status: 'GIVEN', correctionReason: 'Patient later accepted medication' })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/v1/prescriptions/administrations/${administrationId}/corrections`)
      .set('Authorization', `Bearer ${nurseAToken}`)
      .send({ status: 'NOT_GIVEN', correctionReason: '' })
      .expect(400);
    const original = await prisma.medicationAdministration.findFirstOrThrow({ where: { id: administrationId, hospitalId: hospitalAId } });
    expect(original.status).toBe('NOT_GIVEN');
    expect(await prisma.medicationAdministrationCorrection.count({ where: { hospitalId: hospitalAId, administrationId } })).toBe(1);

    await request(app.getHttpServer())
      .post('/api/v1/prescriptions/administrations')
      .set('Authorization', `Bearer ${nurseAToken}`)
      .send({ prescriptionId, prescriptionItemId, patientId: patientBId, status: 'GIVEN' })
      .expect(403);
  });

  it('uses the existing secure activation link and exact same-hospital Patient search', async () => {
    const registered = await request(app.getHttpServer())
      .post('/api/v1/auth/receptionist/patients')
      .set('Authorization', `Bearer ${receptionistToken}`)
      .send({ firstName: 'Secure', lastName: 'Patient', email: `secure-${randomUUID()}@example.test` })
      .expect(201);
    expect(registered.body.data).not.toHaveProperty('password');
    expect(registered.body.data).not.toHaveProperty('token');
    const patientId = registered.body.data.patientId as string;
    const email = (await prisma.patient.findFirstOrThrow({ where: { id: patientId, hospitalId: hospitalAId }, include: { user: { select: { email: true } } } })).user.email;

    await request(app.getHttpServer())
      .get('/api/v1/patients/search')
      .set('Authorization', `Bearer ${receptionistToken}`)
      .query({ patientId })
      .expect(200)
      .expect((response) => expect(response.body.data).toEqual({ id: patientId, name: 'Secure Patient' }));
    await request(app.getHttpServer())
      .get('/api/v1/patients/search')
      .set('Authorization', `Bearer ${receptionistToken}`)
      .query({ email })
      .expect(200)
      .expect((response) => expect(response.body.data).toEqual({ id: patientId, name: 'Secure Patient' }));
    await request(app.getHttpServer())
      .get('/api/v1/patients/search')
      .set('Authorization', `Bearer ${receptionistToken}`)
      .query({ email: email.slice(0, 8) })
      .expect(404);

    const queuedJobs = await emailQueue.getJobs(['waiting', 'delayed', 'active', 'completed', 'failed']);
    const matchingJob = queuedJobs.find((job) => typeof job.data?.to === 'string' && job.data.to === email);
    expect(matchingJob).toBeDefined();
    const linkText = String(matchingJob?.data?.text ?? '');
    const match = linkText.match(/token=([A-Za-z0-9_-]{43,})/);
    expect(match).not.toBeNull();
    const token = match![1];
    await request(app.getHttpServer())
      .post('/api/v1/auth/accept-invitation')
      .send({ token, password: 'Phase2-Setup-Password!' })
      .expect(200);
    await request(app.getHttpServer())
      .post('/api/v1/auth/accept-invitation')
      .send({ token, password: 'Phase2-Reuse-Password!' })
      .expect(401);
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ hospitalSlug: hospitalASlug, email, password: 'Phase2-Setup-Password!' })
      .expect(200);
  });

  it('limits all authentication routes to 100 requests per 15 minutes per trusted client IP', async () => {
    const clientIp = `2001:db8::${randomUUID().split('-')[0]}`;
    for (let count = 0; count < 100; count += 1) {
      await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('X-Forwarded-For', clientIp)
        .expect(401);
    }

    await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('X-Forwarded-For', clientIp)
      .expect(429)
      .expect((response) => {
        expect(response.body.error.code).toBe('RATE_LIMITED');
        expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
      });

    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('X-Forwarded-For', `2001:db8::${randomUUID().split('-')[0]}`)
      .expect(401);
  });
});
