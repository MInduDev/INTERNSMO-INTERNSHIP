import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { AppointmentStatus, LabOrderStatus, LabTestStatus, UserRole } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/config/configure-app';
import { PrismaService } from '../src/modules/prisma/prisma.service';

jest.setTimeout(60_000);

describe('Billing (PostgreSQL + Redis)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;
  let hospitalId: string;
  let patientId: string;
  let appointmentId: string;
  let invoiceId: string;
  let accountantToken: string;
  let adminToken: string;
  let patientToken: string;
  let foreignPatientToken: string;

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    jwt = app.get(JwtService);

    const fixture = await prisma.withWriteContext({ systemJob: true, clientIp: '127.0.0.1', requestId: randomUUID() }, async (tx) => {
      const hospital = await tx.hospital.create({ data: { name: `Billing E2E ${randomUUID()}`, slug: `billing-e2e-${randomUUID()}`, timezone: 'UTC' } });
      const foreignHospital = await tx.hospital.create({ data: { name: `Foreign Billing E2E ${randomUUID()}`, slug: `foreign-billing-e2e-${randomUUID()}`, timezone: 'UTC' } });
      const department = await tx.department.create({ data: { hospitalId: hospital.id, name: 'Billing Department', code: `BD-${randomUUID().slice(0, 8)}`, consultationFee: '100.25' } });
      const accountUser = await tx.user.create({ data: { hospitalId: hospital.id, email: `billing-account-${randomUUID()}@example.test`, passwordHash: 'fixture', role: UserRole.ACCOUNTANT, firstName: 'Billing', lastName: 'Accountant', emailVerifiedAt: new Date() } });
      const adminUser = await tx.user.create({ data: { hospitalId: hospital.id, email: `billing-admin-${randomUUID()}@example.test`, passwordHash: 'fixture', role: UserRole.HOSPITAL_ADMIN, firstName: 'Billing', lastName: 'Admin', emailVerifiedAt: new Date() } });
      const patientUser = await tx.user.create({ data: { hospitalId: hospital.id, email: `billing-patient-${randomUUID()}@example.test`, passwordHash: 'fixture', role: UserRole.PATIENT, firstName: 'Billing', lastName: 'Patient', emailVerifiedAt: new Date() } });
      const foreignPatientUser = await tx.user.create({ data: { hospitalId: foreignHospital.id, email: `foreign-billing-patient-${randomUUID()}@example.test`, passwordHash: 'fixture', role: UserRole.PATIENT, firstName: 'Foreign', lastName: 'Patient', emailVerifiedAt: new Date() } });
      const doctorUser = await tx.user.create({ data: { hospitalId: hospital.id, email: `billing-doctor-${randomUUID()}@example.test`, passwordHash: 'fixture', role: UserRole.DOCTOR, firstName: 'Billing', lastName: 'Doctor', emailVerifiedAt: new Date() } });
      const doctor = await tx.doctor.create({ data: { hospitalId: hospital.id, userId: doctorUser.id, specialization: 'Billing E2E' } });
      await tx.doctorDepartment.create({ data: { hospitalId: hospital.id, doctorId: doctor.id, departmentId: department.id } });
      const patient = await tx.patient.create({ data: { hospitalId: hospital.id, userId: patientUser.id } });
      const foreignPatient = await tx.patient.create({ data: { hospitalId: foreignHospital.id, userId: foreignPatientUser.id } });
      const appointment = await tx.appointment.create({ data: {
        hospitalId: hospital.id, doctorId: doctor.id, patientId: patient.id, departmentId: department.id,
        startAt: new Date(Date.now() - 60_000), endAt: new Date(Date.now() + 60_000),
        scheduledTimezone: 'UTC', startOffsetMinutes: 0, endOffsetMinutes: 0,
        status: AppointmentStatus.IN_PROGRESS, createdByUserId: doctorUser.id,
      } });
      const labTest = await tx.labTest.create({ data: { hospitalId: hospital.id, code: `LAB-${randomUUID().slice(0, 8)}`, name: 'Billing CBC', testType: 'BLOOD', price: '250.50' } });
      await tx.$executeRaw`SELECT set_config('app.actor_user_id', ${doctorUser.id}, true), set_config('app.client_ip', '127.0.0.1', true), set_config('app.system_job', 'off', true)`;
      const medicalRecord = await tx.medicalRecord.create({ data: { hospitalId: hospital.id, appointmentId: appointment.id, createdByDoctorId: doctor.id } });
      const labOrder = await tx.labOrder.create({ data: {
        hospitalId: hospital.id, medicalRecordId: medicalRecord.id, appointmentId: appointment.id,
        patientId: patient.id, orderedByUserId: doctorUser.id, status: LabOrderStatus.ORDERED,
      } });
      await tx.labOrderTest.create({ data: {
        hospitalId: hospital.id, labOrderId: labOrder.id, labTestId: labTest.id,
        appointmentId: appointment.id, patientId: patient.id, lineNumber: 1, status: LabTestStatus.PENDING,
      } });
      return { hospital, foreignHospital, patient, foreignPatient, appointment, accountUser, adminUser, patientUser, foreignPatientUser };
    });
    hospitalId = fixture.hospital.id;
    patientId = fixture.patient.id;
    appointmentId = fixture.appointment.id;

    const sign = (user: { id: string; hospitalId: string; role: UserRole }) => jwt.signAsync({
      sub: user.id, hospitalId: user.hospitalId, role: user.role, jti: randomUUID(), ver: '0',
    }, { secret: process.env.JWT_ACCESS_SECRET, expiresIn: '15m' });
    accountantToken = await sign(fixture.accountUser);
    adminToken = await sign(fixture.adminUser);
    patientToken = await sign(fixture.patientUser);
    foreignPatientToken = await sign(fixture.foreignPatientUser);
  });

  afterAll(async () => { if (app) await app.close(); });

  it('creates a decimal-safe linked invoice and prevents duplicate appointments', async () => {
    const labOrderTest = await prisma.labOrderTest.findFirstOrThrow({ where: { hospitalId } });
    const response = await request(app.getHttpServer()).post('/api/v1/invoices')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        appointmentId, patientId,
        items: [
          { category: 'CONSULTATION', quantity: '1.000', sourceKey: 'consultation:e2e' },
          { category: 'LAB', quantity: '1.000', sourceId: labOrderTest.id, sourceKey: 'lab:e2e' },
          { category: 'ROOM', description: 'Manual room charge', quantity: '1.500', unitPrice: '20.10', sourceKey: 'room:e2e' },
        ],
      }).expect(201);
    const invoice = response.body.data;
    invoiceId = invoice.id;
    expect(invoice.appointmentId).toBe(appointmentId);
    expect(invoice.patientId).toBe(patientId);
    expect(invoice.invoiceNumber).toMatch(/^INV-\d{4}-[A-Z0-9]{12}$/);
    expect(Number(invoice.subtotal)).toBe(380.90);
    expect(Number(invoice.totalAmount)).toBe(380.90);

    await request(app.getHttpServer()).post('/api/v1/invoices')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ appointmentId, patientId, items: [{ category: 'CONSULTATION', quantity: '1.000' }] }).expect(409);
  });

  it('finalizes once and denies modification through a second finalize', async () => {
    await request(app.getHttpServer()).patch(`/api/v1/invoices/${invoiceId}/finalize`)
      .set('Authorization', `Bearer ${accountantToken}`).expect(200);
    const notifications = await prisma.notification.findMany({
      where: { hospitalId, invoiceId, eventType: 'INVOICE_GENERATED' },
      include: { deliveries: { select: { channel: true } } },
    });
    expect(notifications).toHaveLength(1);
    expect(notifications[0].deliveries.map(({ channel }) => channel).sort()).toEqual(['EMAIL', 'IN_APP']);
    await request(app.getHttpServer()).patch(`/api/v1/invoices/${invoiceId}/finalize`)
      .set('Authorization', `Bearer ${accountantToken}`).expect(409);
    expect(await prisma.notification.count({ where: { hospitalId, invoiceId, eventType: 'INVOICE_GENERATED' } })).toBe(1);
  });

  it('enforces patient and report authorization boundaries', async () => {
    await request(app.getHttpServer()).get(`/api/v1/invoices/${invoiceId}`)
      .set('Authorization', `Bearer ${patientToken}`).expect(200);
    await request(app.getHttpServer()).get(`/api/v1/invoices/${invoiceId}`)
      .set('Authorization', `Bearer ${foreignPatientToken}`).expect(404);
    await request(app.getHttpServer()).get('/api/v1/invoices/reports/summary')
      .set('Authorization', `Bearer ${adminToken}`).expect(200);
    await request(app.getHttpServer()).get('/api/v1/invoices/reports/summary')
      .set('Authorization', `Bearer ${patientToken}`).expect(403);

    const dbInvoice = await prisma.invoice.findFirstOrThrow({ where: { id: invoiceId, hospitalId } });
    expect(dbInvoice.status).toBe('FINALIZED');
    expect(dbInvoice.appointmentId).toBe(appointmentId);
  });
});
