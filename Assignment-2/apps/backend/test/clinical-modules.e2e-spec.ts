import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { AppointmentStatus, MedicalEntryType, UserRole } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/config/configure-app';
import { CLINICAL_OBJECT_STORAGE } from '../src/modules/medical-records/clinical-object-storage';
import { PrismaService } from '../src/modules/prisma/prisma.service';

jest.setTimeout(60_000);

describe('EMR and Prescription (PostgreSQL + Redis)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;
  let hospitalId: string;
  let foreignHospitalId: string;
  let doctorUserId: string;
  let patientUserId: string;
  let foreignPatientUserId: string;
  let patientId: string;
  let foreignPatientId: string;
  let appointmentId: string;
  let doctorToken: string;
  let patientToken: string;
  let foreignDoctorToken: string;
  let foreignPatientToken: string;
  let unrelatedPatientToken: string;
  let emrRecordId: string;
  const objects = new Map<string, Buffer>();
  const originalKey = process.env.CLINICAL_ENCRYPTION_KEY;
  const originalVersion = process.env.CLINICAL_ENCRYPTION_KEY_VERSION;

  beforeAll(async () => {
    process.env.CLINICAL_ENCRYPTION_KEY = 'MedCore-Clinical-EMR-Prescription-E2E-key';
    process.env.CLINICAL_ENCRYPTION_KEY_VERSION = '1';
    const storage = {
      put: jest.fn(async (key: string, content: Buffer) => { objects.set(key, content); }),
      get: jest.fn(async (key: string) => {
        const content = objects.get(key);
        return content ? Readable.from([content]) : Readable.from([Buffer.from('%PDF-1.7\n%%EOF\n')]);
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

    const fixture = await prisma.withWriteContext({ systemJob: true, clientIp: '127.0.0.1', requestId: randomUUID() }, async (tx) => {
      const hospital = await tx.hospital.create({ data: { name: `Clinical E2E ${randomUUID()}`, slug: `clinical-e2e-${randomUUID()}`, timezone: 'UTC' } });
      const foreignHospital = await tx.hospital.create({ data: { name: `Foreign Clinical E2E ${randomUUID()}`, slug: `foreign-clinical-e2e-${randomUUID()}`, timezone: 'UTC' } });
      const department = await tx.department.create({ data: { hospitalId: hospital.id, name: 'Clinical E2E', code: `CE-${randomUUID().slice(0, 8)}` } });
      const doctorUser = await tx.user.create({ data: { hospitalId: hospital.id, email: `clinical-doctor-${randomUUID()}@example.test`, passwordHash: 'fixture-only', role: UserRole.DOCTOR, firstName: 'Clinical', lastName: 'Doctor', emailVerifiedAt: new Date() } });
      const patientUser = await tx.user.create({ data: { hospitalId: hospital.id, email: `clinical-patient-${randomUUID()}@example.test`, passwordHash: 'fixture-only', role: UserRole.PATIENT, firstName: 'Clinical', lastName: 'Patient', emailVerifiedAt: new Date() } });
      const foreignPatientUser = await tx.user.create({ data: { hospitalId: foreignHospital.id, email: `foreign-patient-${randomUUID()}@example.test`, passwordHash: 'fixture-only', role: UserRole.PATIENT, firstName: 'Foreign', lastName: 'Patient', emailVerifiedAt: new Date() } });
      const foreignDoctorUser = await tx.user.create({ data: { hospitalId: foreignHospital.id, email: `foreign-doctor-${randomUUID()}@example.test`, passwordHash: 'fixture-only', role: UserRole.DOCTOR, firstName: 'Foreign', lastName: 'Doctor', emailVerifiedAt: new Date() } });
      const unrelatedPatientUser = await tx.user.create({ data: { hospitalId: hospital.id, email: `unrelated-patient-${randomUUID()}@example.test`, passwordHash: 'fixture-only', role: UserRole.PATIENT, firstName: 'Unrelated', lastName: 'Patient', emailVerifiedAt: new Date() } });
      const pharmacistUser = await tx.user.create({ data: { hospitalId: hospital.id, email: `clinical-pharmacist-${randomUUID()}@example.test`, passwordHash: 'fixture-only', role: UserRole.PHARMACIST, firstName: 'Clinical', lastName: 'Pharmacist', emailVerifiedAt: new Date() } });
      const doctor = await tx.doctor.create({ data: { hospitalId: hospital.id, userId: doctorUser.id, specialization: 'Clinical E2E', signatureStorageKey: 'signatures/clinical-e2e.svg' } });
      const patient = await tx.patient.create({ data: { hospitalId: hospital.id, userId: patientUser.id } });
      const foreignPatient = await tx.patient.create({ data: { hospitalId: foreignHospital.id, userId: foreignPatientUser.id } });
      await tx.doctor.create({ data: { hospitalId: foreignHospital.id, userId: foreignDoctorUser.id, specialization: 'Clinical E2E' } });
      await tx.doctorDepartment.create({ data: { hospitalId: hospital.id, doctorId: doctor.id, departmentId: department.id } });
      const appointment = await tx.appointment.create({
        data: {
          hospitalId: hospital.id, doctorId: doctor.id, patientId: patient.id, departmentId: department.id,
          startAt: new Date(Date.now() - 30 * 60_000), endAt: new Date(Date.now() + 30 * 60_000),
          scheduledTimezone: 'UTC', startOffsetMinutes: 0, endOffsetMinutes: 0,
          status: AppointmentStatus.CONFIRMED, createdByUserId: doctorUser.id,
        },
      });
      const medicine = await tx.medicine.create({ data: { hospitalId: hospital.id, name: 'Amoxicillin', searchName: 'amoxicillin', form: 'CAPSULE', strength: '500 mg', stockUnit: 'capsule', reorderLevel: 10 } });
      for (const batchFixture of [
        { prefix: 'VALID', expiresOn: new Date(Date.now() + 180 * 24 * 60 * 60 * 1000) },
        { prefix: 'EXPIRED', expiresOn: new Date('2025-01-01') },
      ]) {
        await tx.$executeRaw`SELECT set_config('app.actor_user_id', ${pharmacistUser.id}, true)`;
        const batch = await tx.medicineBatch.create({
          data: {
            hospitalId: hospital.id,
            medicineId: medicine.id,
            batchNumber: `${batchFixture.prefix}-${randomUUID().slice(0, 8)}`,
            manufacturedOn: new Date('2025-01-01'),
            expiresOn: batchFixture.expiresOn,
            firstReceivedAt: new Date(),
            quantityOnHand: 0,
            quantityQuarantined: 0,
            unitCost: 1,
            mrp: 2,
          },
        });
        await tx.inventoryMovement.create({
          data: {
            hospitalId: hospital.id,
            batchId: batch.id,
            actorUserId: pharmacistUser.id,
            movementType: 'RECEIPT',
            availableDelta: batchFixture.prefix === 'VALID' ? 100 : 0,
            quarantinedDelta: batchFixture.prefix === 'EXPIRED' ? 100 : 0,
            reason: 'Clinical E2E inventory fixture',
            occurredAt: new Date(),
          },
        });
      }
      return { hospital, foreignHospital, doctorUser, pharmacistUser, patientUser, foreignPatientUser, foreignDoctorUser, unrelatedPatientUser, doctor, patient, foreignPatient, appointment, medicine };
    });
    hospitalId = fixture.hospital.id;
    foreignHospitalId = fixture.foreignHospital.id;
    doctorUserId = fixture.doctorUser.id;
    patientUserId = fixture.patientUser.id;
    foreignPatientUserId = fixture.foreignPatientUser.id;
    foreignDoctorToken = await jwt.signAsync({ sub: fixture.foreignDoctorUser.id, hospitalId: foreignHospitalId, role: UserRole.DOCTOR, jti: randomUUID(), ver: '0' }, { secret: process.env.JWT_ACCESS_SECRET, expiresIn: '15m' });
    patientId = fixture.patient.id;
    foreignPatientId = fixture.foreignPatient.id;
    appointmentId = fixture.appointment.id;
    doctorToken = await jwt.signAsync({ sub: doctorUserId, hospitalId, role: UserRole.DOCTOR, jti: randomUUID(), ver: '0' }, { secret: process.env.JWT_ACCESS_SECRET, expiresIn: '15m' });
    patientToken = await jwt.signAsync({ sub: patientUserId, hospitalId, role: UserRole.PATIENT, jti: randomUUID(), ver: '0' }, { secret: process.env.JWT_ACCESS_SECRET, expiresIn: '15m' });
    foreignPatientToken = await jwt.signAsync({ sub: foreignPatientUserId, hospitalId: foreignHospitalId, role: UserRole.PATIENT, jti: randomUUID(), ver: '0' }, { secret: process.env.JWT_ACCESS_SECRET, expiresIn: '15m' });
    unrelatedPatientToken = await jwt.signAsync({ sub: fixture.unrelatedPatientUser.id, hospitalId, role: UserRole.PATIENT, jti: randomUUID(), ver: '0' }, { secret: process.env.JWT_ACCESS_SECRET, expiresIn: '15m' });
    objects.set('signatures/clinical-e2e.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="180" height="50"><text x="10" y="30">Dr Clinical Doctor</text></svg>'));
  });

  afterAll(async () => {
    if (app) await app.close();
    if (originalKey === undefined) delete process.env.CLINICAL_ENCRYPTION_KEY; else process.env.CLINICAL_ENCRYPTION_KEY = originalKey;
    if (originalVersion === undefined) delete process.env.CLINICAL_ENCRYPTION_KEY_VERSION; else process.env.CLINICAL_ENCRYPTION_KEY_VERSION = originalVersion;
  });

  it('creates append-only EMR entries and amendments with patient, Doctor and tenant scope', async () => {
    const started = await request(app.getHttpServer())
      .post('/api/v1/medical-records')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ appointmentId })
      .expect(201);
    const recordId = started.body.data.id as string;
    emrRecordId = recordId;
    const entry = await request(app.getHttpServer())
      .post(`/api/v1/medical-records/${recordId}/entries`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ entryType: MedicalEntryType.GENERAL_NOTE, payload: { text: 'Initial clinical note' } })
      .expect(201);
    const entryId = entry.body.data.id as string;
    await request(app.getHttpServer())
      .post(`/api/v1/medical-records/${recordId}/entries/${entryId}/amendments`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ targetFieldPath: 'text', correctedValue: 'Amended clinical note', reason: 'Corrected transcription' })
      .expect(201);
    await request(app.getHttpServer())
      .get(`/api/v1/medical-records/${patientId}`)
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200)
      .expect((response) => {
        expect(response.body.data.items[0].entries[0].payload).toEqual({ text: 'Initial clinical note' });
        expect(response.body.data.items[0].entries[0].amendments).toHaveLength(1);
      });
    await request(app.getHttpServer())
      .get(`/api/v1/medical-records/${patientId}`)
      .set('Authorization', `Bearer ${unrelatedPatientToken}`)
      .expect(404);
    await request(app.getHttpServer())
      .get(`/api/v1/medical-records/${foreignPatientId}`)
      .set('Authorization', `Bearer ${foreignDoctorToken}`)
      .expect(404);
    await expect(
      prisma.withWriteContext({ systemJob: true, hospitalId }, (tx) =>
        tx.medicalRecordEntry.update({
          where: { hospitalId_id: { hospitalId, id: entryId } },
          data: { payloadCiphertext: new Uint8Array([1]) },
        }),
      ),
    ).rejects.toThrow();
  });

  it('creates signed prescriptions only for active unexpired stock and protects PDF download', async () => {
    const recordId = emrRecordId;
    const catalogue = await request(app.getHttpServer())
      .get('/api/v1/medicines')
      .set('Authorization', `Bearer ${doctorToken}`)
      .query({ search: 'Amoxicillin' })
      .expect(200);
    expect(catalogue.body.data.items).toHaveLength(1);
    expect(catalogue.body.data.items[0].batches.map((batch: { batchNumber: string }) => batch.batchNumber).join(',')).not.toContain('EXPIRED');

    const medicineId = catalogue.body.data.items[0].id as string;
    const prescription = await request(app.getHttpServer())
      .post('/api/v1/prescriptions')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({
        appointmentId,
        medicalRecordId: recordId,
        items: [{ medicineId, dosage: '500 mg', frequency: 'BD', durationDays: 5, quantity: 10, quantityUnit: 'tablets' }],
      })
      .expect(201);
    const prescriptionId = prescription.body.data.id as string;
    const readyNotifications = await prisma.notification.findMany({
      where: { hospitalId, prescriptionId, eventType: 'PRESCRIPTION_READY', recipientUserId: patientUserId },
      include: { deliveries: { select: { channel: true } } },
    });
    expect(readyNotifications).toHaveLength(1);
    expect(readyNotifications[0].deliveries.map(({ channel }) => channel).sort()).toEqual(['IN_APP', 'SMS']);
    await request(app.getHttpServer())
      .get(`/api/v1/prescriptions/${prescriptionId}/pdf`)
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200)
      .expect('Cache-Control', 'private, no-store')
      .expect('Content-Type', /application\/pdf/);
    await request(app.getHttpServer())
      .get(`/api/v1/prescriptions/${prescriptionId}/pdf`)
      .set('Authorization', `Bearer ${unrelatedPatientToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/prescriptions/${prescriptionId}/pdf`)
      .set('Authorization', `Bearer ${foreignPatientToken}`)
      .expect(404);
    await request(app.getHttpServer())
      .get(`/api/v1/prescriptions/${prescriptionId}`)
      .set('Authorization', `Bearer ${foreignDoctorToken}`)
      .expect(404);
  });
});
