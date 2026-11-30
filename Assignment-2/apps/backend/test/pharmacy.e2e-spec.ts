import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { AppointmentStatus, InventoryMovementType, UserRole } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import type { Job } from 'bullmq';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { SYSTEM_ACTOR_ID } from '../src/common/system-actor';
import { configureApp } from '../src/config/configure-app';
import { CLINICAL_OBJECT_STORAGE } from '../src/modules/medical-records/clinical-object-storage';
import { PharmacyExpiryProcessor } from '../src/modules/pharmacy/pharmacy-expiry.service';
import { PrismaService } from '../src/modules/prisma/prisma.service';

jest.setTimeout(90_000);

describe('Pharmacy (PostgreSQL + Redis)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;
  let hospitalId: string;
  let doctorToken: string;
  let pharmacistToken: string;
  let foreignPatientToken: string;
  let foreignPharmacistToken: string;
  let appointmentId: string;
  let medicalRecordId: string;
  let medicineId: string;
  let prescriptionId: string;
  let prescriptionItemId: string;
  let pharmacistUserId: string;
  const objects = new Map<string, Buffer>();
  const roleTokens = new Map<UserRole, string>();
  const originalKey = process.env.CLINICAL_ENCRYPTION_KEY;
  const originalVersion = process.env.CLINICAL_ENCRYPTION_KEY_VERSION;

  async function tokenFor(user: { id: string; hospitalId: string; role: UserRole }): Promise<string> {
    return jwt.signAsync({ sub: user.id, hospitalId: user.hospitalId, role: user.role, jti: randomUUID(), ver: '0' }, { secret: process.env.JWT_ACCESS_SECRET, expiresIn: '15m' });
  }

  beforeAll(async () => {
    process.env.CLINICAL_ENCRYPTION_KEY = 'MedCore-Pharmacy-E2E-key-not-for-production';
    process.env.CLINICAL_ENCRYPTION_KEY_VERSION = '1';
    const storage = {
      put: jest.fn(async (key: string, content: Buffer) => { objects.set(key, content); }),
      get: jest.fn(async (key: string) => Readable.from([objects.get(key) ?? Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><text>Signature</text></svg>')])),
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
      const hospital = await tx.hospital.create({ data: { name: `Pharmacy E2E ${randomUUID()}`, slug: `pharmacy-e2e-${randomUUID()}`, timezone: 'Asia/Kolkata' } });
      const foreignHospital = await tx.hospital.create({ data: { name: `Foreign Pharmacy E2E ${randomUUID()}`, slug: `foreign-pharmacy-e2e-${randomUUID()}`, timezone: 'UTC' } });
      const department = await tx.department.create({ data: { hospitalId: hospital.id, name: 'Pharmacy E2E', code: `PE-${randomUUID().slice(0, 8)}` } });
      const platformHospital = await tx.hospital.findFirst({ where: { isPlatformTenant: true } });
      if (!platformHospital) throw new Error('Platform hospital is required for Super Admin fixture');
      const users = await Promise.all(Object.values(UserRole).filter((role) => role !== UserRole.SUPER_ADMIN && role !== UserRole.SYSTEM).map((role) => tx.user.create({
        data: { hospitalId: hospital.id, email: `pharmacy-${role.toLowerCase()}-${randomUUID()}@example.test`, passwordHash: 'fixture-only', role, firstName: 'Pharmacy', lastName: role, emailVerifiedAt: new Date() },
      })));
      users.push(await tx.user.create({
        data: { hospitalId: platformHospital.id, email: `pharmacy-super-admin-${randomUUID()}@example.test`, passwordHash: 'fixture-only', role: UserRole.SUPER_ADMIN, firstName: 'Pharmacy', lastName: 'SuperAdmin', emailVerifiedAt: new Date() },
      }));
      const doctorUser = users.find((user) => user.role === UserRole.DOCTOR)!;
      const pharmacistUser = users.find((user) => user.role === UserRole.PHARMACIST)!;
      const patientUser = users.find((user) => user.role === UserRole.PATIENT)!;
      const foreignPatientUser = await tx.user.create({ data: { hospitalId: foreignHospital.id, email: `foreign-pharmacy-patient-${randomUUID()}@example.test`, passwordHash: 'fixture-only', role: UserRole.PATIENT, firstName: 'Foreign', lastName: 'Patient', emailVerifiedAt: new Date() } });
      const foreignPharmacistUser = await tx.user.create({ data: { hospitalId: foreignHospital.id, email: `foreign-pharmacy-pharmacist-${randomUUID()}@example.test`, passwordHash: 'fixture-only', role: UserRole.PHARMACIST, firstName: 'Foreign', lastName: 'Pharmacist', emailVerifiedAt: new Date() } });
      const doctor = await tx.doctor.create({ data: { hospitalId: hospital.id, userId: doctorUser.id, specialization: 'Pharmacy E2E', signatureStorageKey: 'signatures/pharmacy-e2e.svg' } });
      const patient = await tx.patient.create({ data: { hospitalId: hospital.id, userId: patientUser.id } });
      await tx.patient.create({ data: { hospitalId: foreignHospital.id, userId: foreignPatientUser.id } });
      await tx.doctorDepartment.create({ data: { hospitalId: hospital.id, doctorId: doctor.id, departmentId: department.id } });
      const appointment = await tx.appointment.create({ data: {
        hospitalId: hospital.id, doctorId: doctor.id, patientId: patient.id, departmentId: department.id,
        startAt: new Date(Date.now() - 30 * 60_000), endAt: new Date(Date.now() + 30 * 60_000),
        scheduledTimezone: 'Asia/Kolkata', startOffsetMinutes: 330, endOffsetMinutes: 330,
        status: AppointmentStatus.IN_PROGRESS, createdByUserId: doctorUser.id,
      } });
      await tx.$executeRaw`SELECT set_config('app.actor_user_id', ${doctorUser.id}, true)`;
      const record = await tx.medicalRecord.create({ data: { hospitalId: hospital.id, appointmentId: appointment.id, createdByDoctorId: doctor.id } });
      return { hospital, foreignHospital, platformHospital, users, doctorUser, pharmacistUser, patientUser, foreignPatientUser, foreignPharmacistUser, doctor, patient, appointment, record };
    });
    hospitalId = fixture.hospital.id;
    pharmacistUserId = fixture.pharmacistUser.id;
    const systemActor = await prisma.withWriteContext({ systemJob: true, hospitalId: fixture.platformHospital.id }, (tx) =>
      tx.user.findFirst({ where: { id: SYSTEM_ACTOR_ID }, select: { id: true } }),
    );
    if (!systemActor) {
      await prisma.withWriteContext({ systemJob: true, hospitalId: fixture.platformHospital.id }, async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.actor_user_id', ${SYSTEM_ACTOR_ID}, true)`;
        await tx.user.create({ data: {
          id: SYSTEM_ACTOR_ID,
          hospitalId: fixture.platformHospital.id,
          email: 'system@medcore.invalid',
          passwordHash: '!system-principal-no-interactive-login!',
          role: UserRole.SYSTEM,
          firstName: 'MedCore',
          lastName: 'System',
          emailVerifiedAt: null,
          isActive: true,
        } });
      });
    }
    appointmentId = fixture.appointment.id;
    medicalRecordId = fixture.record.id;
    objects.set('signatures/pharmacy-e2e.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="180" height="50"><text x="10" y="30">Dr Pharmacy</text></svg>'));
    for (const user of fixture.users) roleTokens.set(user.role, await tokenFor(user));
    doctorToken = roleTokens.get(UserRole.DOCTOR)!;
    pharmacistToken = roleTokens.get(UserRole.PHARMACIST)!;
    foreignPatientToken = await tokenFor(fixture.foreignPatientUser);
    foreignPharmacistToken = await tokenFor(fixture.foreignPharmacistUser);
  });

  afterAll(async () => {
    if (app) await app.close();
    if (originalKey === undefined) delete process.env.CLINICAL_ENCRYPTION_KEY; else process.env.CLINICAL_ENCRYPTION_KEY = originalKey;
    if (originalVersion === undefined) delete process.env.CLINICAL_ENCRYPTION_KEY_VERSION; else process.env.CLINICAL_ENCRYPTION_KEY_VERSION = originalVersion;
  });

  it('applies all-nine-role permissions and tenant isolation to catalogue and stock APIs', async () => {
    for (const role of Object.values(UserRole)) {
      const token = roleTokens.get(role);
      if (!token) continue;
      const catalogue = await request(app.getHttpServer()).get('/api/v1/pharmacy/medicines').set('Authorization', `Bearer ${token}`);
      expect(catalogue.status === 200).toBe(role === UserRole.DOCTOR || role === UserRole.PHARMACIST);
      const receive = await request(app.getHttpServer()).post('/api/v1/pharmacy/batches/receive').set('Authorization', `Bearer ${token}`).send({
        medicineId: randomUUID(), batchNumber: 'RBAC', manufacturedOn: '2026-01-01', expiresOn: '2027-01-01', quantity: 1, unitCost: 1, mrp: 2,
      });
      expect(receive.status === 403).toBe(role !== UserRole.PHARMACIST);
    }
  });

  it('creates and receives medicine batches, exposes balances and movement history', async () => {
    const medicine = await request(app.getHttpServer()).post('/api/v1/pharmacy/medicines')
      .set('Authorization', `Bearer ${pharmacistToken}`)
      .send({ name: `Amoxicillin ${randomUUID().slice(0, 8)}`, form: 'CAPSULE', strength: '500 mg', stockUnit: 'capsules', reorderLevel: 20 })
      .expect(201);
    medicineId = medicine.body.data.id;
    await request(app.getHttpServer()).get(`/api/v1/pharmacy/medicines/${medicineId}`)
      .set('Authorization', `Bearer ${doctorToken}`).expect(200);
    await request(app.getHttpServer()).post('/api/v1/pharmacy/batches/receive')
      .set('Authorization', `Bearer ${pharmacistToken}`)
      .send({ medicineId, batchNumber: `FIFO-A-${randomUUID()}`, manufacturedOn: '2026-01-01', expiresOn: '2027-01-01', quantity: 5, unitCost: 1, mrp: 2 })
      .expect(201);
    await request(app.getHttpServer()).post('/api/v1/pharmacy/batches/receive')
      .set('Authorization', `Bearer ${pharmacistToken}`)
      .send({ medicineId, batchNumber: `FIFO-B-${randomUUID()}`, manufacturedOn: '2026-01-02', expiresOn: '2027-06-01', quantity: 10, unitCost: 1, mrp: 2 })
      .expect(201);
    const receivedBatches = await prisma.medicineBatch.findMany({
      where: { hospitalId, medicineId, batchNumber: { startsWith: 'FIFO-' } },
      select: { id: true },
    });
    const lowStockNotifications = await prisma.notification.findMany({
      where: {
        hospitalId,
        eventType: 'LOW_STOCK',
        recipientUserId: pharmacistUserId,
        medicineBatchId: { in: receivedBatches.map(({ id }) => id) },
      },
      include: { deliveries: { select: { channel: true } } },
    });
    expect(lowStockNotifications.length).toBeGreaterThan(0);
    expect(lowStockNotifications.every(({ deliveries }) =>
      deliveries.some(({ channel }) => channel === 'IN_APP') && deliveries.some(({ channel }) => channel === 'EMAIL'),
    )).toBe(true);
    await request(app.getHttpServer()).get('/api/v1/pharmacy/batches')
      .set('Authorization', `Bearer ${pharmacistToken}`).query({ medicineId }).expect(200)
      .expect((response) => expect(response.body.data.items).toHaveLength(2));
    await request(app.getHttpServer()).get('/api/v1/pharmacy/movements')
      .set('Authorization', `Bearer ${pharmacistToken}`).query({ medicineId }).expect(200)
      .expect((response) => expect(response.body.data.items.length).toBeGreaterThanOrEqual(2));
  });

  it('verifies signed prescriptions and dispenses atomically in FIFO order with duplicate protection', async () => {
    const prescription = await request(app.getHttpServer()).post('/api/v1/prescriptions')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({
        appointmentId,
        medicalRecordId,
        items: [{ medicineId, dosage: '500 mg', frequency: 'BD', durationDays: 5, quantity: 12, quantityUnit: 'capsules', refillsRemaining: 0 }],
      }).expect(201);
    prescriptionId = prescription.body.data.id;
    prescriptionItemId = prescription.body.data.items[0].id;

    await request(app.getHttpServer()).get('/api/v1/prescriptions')
      .set('Authorization', `Bearer ${pharmacistToken}`)
      .query({ page: 1, pageSize: 20 })
      .expect(200)
      .expect((response) => {
        const queuedPrescription = response.body.data.items.find((item: { id: string }) => item.id === prescriptionId);
        expect(queuedPrescription).toMatchObject({ isDispensed: false });
        expect(response.body.data.items.every((item: { status: string }) => item.status === 'SIGNED')).toBe(true);
      });
    await request(app.getHttpServer()).get(`/api/v1/prescriptions/${prescriptionId}`)
      .set('Authorization', `Bearer ${pharmacistToken}`)
      .expect(200)
      .expect((response) => expect(response.body.data.id).toBe(prescriptionId));

    const dispenseIdempotencyKey = randomUUID();
    const completeDispense = { items: [{ prescriptionItemId }], idempotencyKey: dispenseIdempotencyKey };
    await request(app.getHttpServer()).post(`/api/v1/pharmacy/prescriptions/${prescriptionId}/dispense`)
      .set('Authorization', `Bearer ${roleTokens.get(UserRole.NURSE)!}`)
      .send(completeDispense)
      .expect(403);
    await request(app.getHttpServer()).post(`/api/v1/pharmacy/prescriptions/${prescriptionId}/dispense`)
      .set('Authorization', `Bearer ${pharmacistToken}`)
      .send(completeDispense)
      .expect(201);
    const idempotentRetry = await request(app.getHttpServer()).post(`/api/v1/pharmacy/prescriptions/${prescriptionId}/dispense`)
      .set('Authorization', `Bearer ${pharmacistToken}`)
      .send(completeDispense)
      .expect(201);
    expect(idempotentRetry.body.data).toMatchObject({ prescriptionId, dispensed: true });
    await request(app.getHttpServer()).post(`/api/v1/pharmacy/prescriptions/${prescriptionId}/dispense`)
      .set('Authorization', `Bearer ${foreignPharmacistToken}`)
      .send(completeDispense)
      .expect(404);

    await request(app.getHttpServer()).get('/api/v1/prescriptions')
      .set('Authorization', `Bearer ${pharmacistToken}`)
      .query({ page: 1, pageSize: 20 })
      .expect(200)
      .expect((response) => {
        const queuedPrescription = response.body.data.items.find((item: { id: string }) => item.id === prescriptionId);
        expect(queuedPrescription).toMatchObject({ isDispensed: true });
      });

    const duplicate = await request(app.getHttpServer()).post(`/api/v1/pharmacy/prescriptions/${prescriptionId}/dispense`)
      .set('Authorization', `Bearer ${pharmacistToken}`)
      .send({ items: [{ prescriptionItemId }], idempotencyKey: randomUUID() })
      .expect(409);
    expect(duplicate.body.error.code).toBe('PRESCRIPTION_ALREADY_DISPENSED');

    const insufficientPrescription = await request(app.getHttpServer()).post('/api/v1/prescriptions')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({
        appointmentId,
        medicalRecordId,
        items: [{ medicineId, dosage: '500 mg', frequency: 'OD', durationDays: 1, quantity: 500, quantityUnit: 'capsules', refillsRemaining: 0 }],
      }).expect(201);
    const insufficient = await request(app.getHttpServer()).post(`/api/v1/pharmacy/prescriptions/${insufficientPrescription.body.data.id}/dispense`)
      .set('Authorization', `Bearer ${pharmacistToken}`)
      .send({ items: insufficientPrescription.body.data.items.map((item: { id: string }) => ({ prescriptionItemId: item.id })), idempotencyKey: randomUUID() })
      .expect(409);
    expect(insufficient.body.error.code).toBe('INSUFFICIENT_STOCK');

    const firstLineMedicine = await request(app.getHttpServer()).post('/api/v1/pharmacy/medicines')
      .set('Authorization', `Bearer ${pharmacistToken}`)
      .send({ name: `First line ${randomUUID()}`, form: 'TABLET', stockUnit: 'tablets', reorderLevel: 1 })
      .expect(201);
    await request(app.getHttpServer()).post('/api/v1/pharmacy/batches/receive')
      .set('Authorization', `Bearer ${pharmacistToken}`)
      .send({
        medicineId: firstLineMedicine.body.data.id,
        batchNumber: `FIRST-LINE-${randomUUID()}`,
        manufacturedOn: '2026-11-01',
        expiresOn: '2027-12-31',
        quantity: 5,
        unitCost: 1,
        mrp: 2,
      }).expect(201);
    const secondMedicine = await request(app.getHttpServer()).post('/api/v1/pharmacy/medicines')
      .set('Authorization', `Bearer ${pharmacistToken}`)
      .send({ name: `Second ${randomUUID()}`, form: 'TABLET', stockUnit: 'tablets', reorderLevel: 1 })
      .expect(201);
    await request(app.getHttpServer()).post('/api/v1/pharmacy/batches/receive')
      .set('Authorization', `Bearer ${pharmacistToken}`)
      .send({
        medicineId: secondMedicine.body.data.id,
        batchNumber: `COMPLETE-${randomUUID()}`,
        manufacturedOn: '2026-11-01',
        expiresOn: '2027-12-31',
        quantity: 5,
        unitCost: 1,
        mrp: 2,
      }).expect(201);
    const multiLinePrescription = await request(app.getHttpServer()).post('/api/v1/prescriptions')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({
        appointmentId,
        medicalRecordId,
        items: [
          { medicineId: firstLineMedicine.body.data.id, dosage: '1 mg', frequency: 'OD', durationDays: 1, quantity: 1, quantityUnit: 'tablets', refillsRemaining: 0 },
          { medicineId: secondMedicine.body.data.id, dosage: '1 mg', frequency: 'OD', durationDays: 1, quantity: 1, quantityUnit: 'tablets', refillsRemaining: 0 },
        ],
      }).expect(201);
    const multiLineItems = multiLinePrescription.body.data.items as Array<{ id: string }>;
    const incompleteDispense = await request(app.getHttpServer()).post(`/api/v1/pharmacy/prescriptions/${multiLinePrescription.body.data.id}/dispense`)
      .set('Authorization', `Bearer ${pharmacistToken}`)
      .send({ items: [{ prescriptionItemId: multiLineItems[0].id }], idempotencyKey: randomUUID() })
      .expect(400);
    expect(incompleteDispense.body.error.code).toBe('INCOMPLETE_DISPENSE');
    expect(await prisma.inventoryMovement.count({ where: { hospitalId, prescriptionItemId: { in: multiLineItems.map((item) => item.id) } } })).toBe(0);
    await request(app.getHttpServer()).post(`/api/v1/pharmacy/prescriptions/${multiLinePrescription.body.data.id}/dispense`)
      .set('Authorization', `Bearer ${pharmacistToken}`)
      .send({ items: multiLineItems.map((item) => ({ prescriptionItemId: item.id })), idempotencyKey: randomUUID() })
      .expect(201);

    const firstPrescription = await prisma.withWriteContext({ systemJob: true, hospitalId }, (tx) =>
      tx.prescription.findFirstOrThrow({
        where: { id: prescriptionId },
        include: { items: true },
      }),
    );
    expect(firstPrescription.items).toHaveLength(1);
    const movements = await prisma.withWriteContext({ systemJob: true, hospitalId }, (tx) =>
      tx.inventoryMovement.findMany({
        where: { prescriptionItemId },
        orderBy: { occurredAt: 'asc' },
        select: { batchId: true, availableDelta: true },
      }),
    );
    expect(movements).toHaveLength(2);
    expect(Number(movements[0].availableDelta)).toBe(-5);
    expect(Number(movements[1].availableDelta)).toBe(-7);
    const pharmacyInvoice = await prisma.withWriteContext({ systemJob: true, hospitalId }, (tx) =>
      tx.invoice.findFirst({
        where: { appointmentId },
        include: { items: { where: { category: 'PHARMACY' } } },
      }),
    );
    expect(pharmacyInvoice).not.toBeNull();
    expect(pharmacyInvoice!.items.length).toBeGreaterThanOrEqual(2);

    const concurrentPrescription = await request(app.getHttpServer()).post('/api/v1/prescriptions')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({
        appointmentId,
        medicalRecordId,
        items: [{ medicineId, dosage: '500 mg', frequency: 'OD', durationDays: 1, quantity: 1, quantityUnit: 'capsules', refillsRemaining: 0 }],
      }).expect(201);
    const concurrentItemId = concurrentPrescription.body.data.items[0].id;
    const concurrentResponses = await Promise.all([
      request(app.getHttpServer()).post(`/api/v1/pharmacy/prescriptions/${concurrentPrescription.body.data.id}/dispense`)
        .set('Authorization', `Bearer ${pharmacistToken}`)
        .send({ items: [{ prescriptionItemId: concurrentItemId }], idempotencyKey: randomUUID() }),
      request(app.getHttpServer()).post(`/api/v1/pharmacy/prescriptions/${concurrentPrescription.body.data.id}/dispense`)
        .set('Authorization', `Bearer ${pharmacistToken}`)
        .send({ items: [{ prescriptionItemId: concurrentItemId }], idempotencyKey: randomUUID() }),
    ]);
    expect(concurrentResponses.map((response) => response.status).sort()).toEqual([201, 409]);

    await request(app.getHttpServer()).post(`/api/v1/pharmacy/prescriptions/${randomUUID()}/dispense`)
      .set('Authorization', `Bearer ${pharmacistToken}`)
      .send({ items: [{ prescriptionItemId: randomUUID() }] }).expect(404);
  });

  it('rejects negative, expired and cross-hospital dispensing paths', async () => {
    const expiredMedicine = await request(app.getHttpServer()).post('/api/v1/pharmacy/medicines')
      .set('Authorization', `Bearer ${pharmacistToken}`)
      .send({ name: `Expired ${randomUUID().slice(0, 8)}`, form: 'TABLET', stockUnit: 'tablets', reorderLevel: 1 })
      .expect(201);
    const expiredBatch = await prisma.withWriteContext({ userId: pharmacistUserId, actorHospitalId: hospitalId, hospitalId, role: UserRole.PHARMACIST, clientIp: '127.0.0.1', requestId: randomUUID() }, (tx) =>
      tx.medicineBatch.create({
        data: {
          hospitalId, medicineId: expiredMedicine.body.data.id, batchNumber: `EXP-${randomUUID()}`,
          manufacturedOn: new Date('2024-01-01'), expiresOn: new Date('2025-01-01'), firstReceivedAt: new Date(),
          quantityOnHand: 0, quantityQuarantined: 0, unitCost: 1, mrp: 2,
        },
      }),
    );
    await prisma.withWriteContext({ userId: pharmacistUserId, actorHospitalId: hospitalId, hospitalId, role: UserRole.PHARMACIST, clientIp: '127.0.0.1', requestId: randomUUID() }, (tx) =>
      tx.inventoryMovement.create({
        data: {
          hospitalId, batchId: expiredBatch.id, actorUserId: pharmacistUserId,
          movementType: InventoryMovementType.RECEIPT, availableDelta: 0, quarantinedDelta: 5,
          reason: 'Expired quarantine fixture', occurredAt: new Date(),
        },
      }),
    );
    const availableBatch = await request(app.getHttpServer()).post('/api/v1/pharmacy/batches/receive')
      .set('Authorization', `Bearer ${pharmacistToken}`)
      .send({
        medicineId: expiredMedicine.body.data.id,
        batchNumber: `ELIGIBLE-${randomUUID()}`,
        manufacturedOn: '2026-11-01',
        expiresOn: '2027-12-31',
        quantity: 1,
        unitCost: 1,
        mrp: 2,
      }).expect(201);
    const expiredPrescription = await request(app.getHttpServer()).post('/api/v1/prescriptions')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({
        appointmentId,
        medicalRecordId,
        items: [{ medicineId: expiredMedicine.body.data.id, dosage: '1 mg', frequency: 'OD', durationDays: 1, quantity: 1, quantityUnit: 'tablets', refillsRemaining: 0 }],
      }).expect(201);
    await request(app.getHttpServer()).post(`/api/v1/pharmacy/batches/${availableBatch.body.data.batch.id}/adjust`)
      .set('Authorization', `Bearer ${pharmacistToken}`)
      .send({ quantityDelta: -1, reason: 'Reserve the unexpired test stock before dispensing' })
      .expect(201);
    const expiredDispense = await request(app.getHttpServer()).post(`/api/v1/pharmacy/prescriptions/${expiredPrescription.body.data.id}/dispense`)
      .set('Authorization', `Bearer ${pharmacistToken}`)
      .send({ items: expiredPrescription.body.data.items.map((item: { id: string }) => ({ prescriptionItemId: item.id })), idempotencyKey: randomUUID() })
      .expect(409);
    expect(expiredDispense.body.error.code).toBe('INSUFFICIENT_STOCK');
    await request(app.getHttpServer()).get('/api/v1/pharmacy/expiry-alerts')
      .set('Authorization', `Bearer ${pharmacistToken}`).query({ days: 30 }).expect(200);

    await request(app.getHttpServer()).post(`/api/v1/pharmacy/prescriptions/${randomUUID()}/dispense`)
      .set('Authorization', `Bearer ${foreignPatientToken}`)
      .send({ items: [{ prescriptionItemId: randomUUID() }] }).expect(403);
  });

  it('allows only pharmacists to adjust stock and records immutable audit movements', async () => {
    const batch = await prisma.withWriteContext({ systemJob: true, hospitalId }, (tx) =>
      tx.medicineBatch.findFirst({ where: { medicineId, quantityOnHand: { gt: 0 } }, orderBy: { expiresOn: 'asc' } }),
    );
    expect(batch).not.toBeNull();
    await request(app.getHttpServer()).post(`/api/v1/pharmacy/batches/${batch!.id}/adjust`)
      .set('Authorization', `Bearer ${pharmacistToken}`)
      .send({ quantityDelta: -1, reason: 'Verified cycle count discrepancy' })
      .expect(201);
    await request(app.getHttpServer()).post(`/api/v1/pharmacy/batches/${batch!.id}/adjust`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ quantityDelta: -1, reason: 'Unauthorized adjustment' })
      .expect(403);
    await expect(prisma.withWriteContext({ systemJob: true, hospitalId }, (tx) =>
      tx.inventoryMovement.updateMany({ where: { batchId: batch!.id }, data: { reason: 'tampered' } }),
    )).rejects.toThrow();
  });

  it('attributes scheduled expired-batch audit events to SYSTEM with the originating database IP when available', async () => {
    const fixture = await prisma.withWriteContext({
      userId: pharmacistUserId, actorHospitalId: hospitalId, hospitalId, role: UserRole.PHARMACIST,
      clientIp: '127.0.0.1', requestId: randomUUID(),
    }, async (tx) => {
      const medicine = await tx.medicine.create({
        data: { hospitalId, name: `Expiry audit ${randomUUID()}`, searchName: 'expiry audit', form: 'TABLET', stockUnit: 'tablets', reorderLevel: 1 },
      });
      const batch = await tx.medicineBatch.create({
        data: {
          hospitalId, medicineId: medicine.id, batchNumber: `SYSTEM-EXP-${randomUUID()}`,
          manufacturedOn: new Date('2019-01-01'), expiresOn: new Date('2099-01-01'), firstReceivedAt: new Date(),
          quantityOnHand: 0, quantityQuarantined: 0, unitCost: 1, mrp: 2,
        },
      });
      const receipt = await tx.inventoryMovement.create({
        data: {
          hospitalId, batchId: batch.id, actorUserId: pharmacistUserId, movementType: InventoryMovementType.RECEIPT,
          availableDelta: 5, quarantinedDelta: 0, reason: 'Expiry audit test fixture', occurredAt: new Date(),
        },
      });
      await tx.medicineBatch.update({ where: { id: batch.id }, data: { expiresOn: new Date('2020-01-01') } });
      return { batch, receipt };
    });

    const before = new Date();
    await app.get(PharmacyExpiryProcessor).process({ id: `phase4-${randomUUID()}` } as Job);
    const expiredMovement = await prisma.inventoryMovement.findFirstOrThrow({
      where: { hospitalId, batchId: fixture.batch.id, reason: 'AUTO_EXPIRED' },
      select: { id: true, actorUserId: true, occurredAt: true },
    });
    expect(expiredMovement.actorUserId).toBeNull();
    const receiptAudit = await prisma.auditLog.findFirstOrThrow({
      where: { hospitalId, targetId: fixture.receipt.id, targetType: 'InventoryMovement', action: 'CREATE' },
    });
    expect(receiptAudit.actorUserId).toBe(pharmacistUserId);
    const batchAudits = await prisma.auditLog.findMany({
      where: {
        hospitalId,
        targetId: fixture.batch.id,
        targetType: 'MedicineBatch',
        action: 'UPDATE',
        actorUserId: SYSTEM_ACTOR_ID,
      },
    });
    const movementAudits = await prisma.auditLog.findMany({
      where: {
        hospitalId,
        targetId: expiredMovement.id,
        targetType: 'InventoryMovement',
        action: 'CREATE',
        actorUserId: SYSTEM_ACTOR_ID,
      },
    });
    expect(batchAudits).toHaveLength(1);
    expect(movementAudits).toHaveLength(1);
    const batchAudit = batchAudits[0];
    const movementAudit = movementAudits[0];
    expect(batchAudit).toMatchObject({ targetId: fixture.batch.id, actorUserId: SYSTEM_ACTOR_ID, action: 'UPDATE' });
    expect(movementAudit).toMatchObject({ targetId: expiredMovement.id, actorUserId: SYSTEM_ACTOR_ID, action: 'CREATE' });
    for (const audit of [batchAudit, movementAudit]) {
      expect(audit?.occurredAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
      expect(audit?.occurredAt.getTime()).toBeLessThanOrEqual(Date.now());
    }
    const [{ clientIp: databasePeerIp }] = await prisma.$queryRaw<Array<{ clientIp: string | null }>>`
      SELECT host(inet_client_addr()) AS "clientIp"
    `;
    expect(batchAudit?.ipAddress).toBe(databasePeerIp);
    expect(movementAudit?.ipAddress).toBe(databasePeerIp);
  });
});
