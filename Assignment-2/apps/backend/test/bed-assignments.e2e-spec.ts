import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { UserRole } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/config/configure-app';
import { PrismaService } from '../src/modules/prisma/prisma.service';

jest.setTimeout(60_000);

describe('Bed assignments (isolated PostgreSQL + Redis)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let adminId: string;
  let hospitalId: string;
  let bedIds: string[];
  let patientIds: string[];
  let foreignHospitalId: string;
  let foreignBedId: string;
  let adminToken: string;
  const originalEncryptionKey = process.env.CLINICAL_ENCRYPTION_KEY;
  const originalEncryptionVersion = process.env.CLINICAL_ENCRYPTION_KEY_VERSION;

  beforeAll(async () => {
    process.env.CLINICAL_ENCRYPTION_KEY = 'Bed-assignment-E2E-only-key-never-use-for-real-data';
    process.env.CLINICAL_ENCRYPTION_KEY_VERSION = '1';

    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    const jwt = app.get(JwtService);

    const fixture = await prisma.withWriteContext({ systemJob: true, clientIp: '127.0.0.1', requestId: randomUUID() }, async (tx) => {
      const hospital = await tx.hospital.create({
        data: { name: `Bed Assignment E2E ${randomUUID()}`, slug: `bed-assignment-e2e-${randomUUID()}`, timezone: 'Asia/Kolkata' },
        select: { id: true },
      });
      const admin = await tx.user.create({
        data: {
          hospitalId: hospital.id,
          email: `bed-admin-${randomUUID()}@example.test`,
          passwordHash: 'fixture-only-unused',
          role: UserRole.HOSPITAL_ADMIN,
          firstName: 'Bed',
          lastName: 'Administrator',
          emailVerifiedAt: new Date(),
        },
        select: { id: true, hospitalId: true, role: true },
      });
      const patients = await Promise.all(Array.from({ length: 5 }, async (_, index) => {
        const user = await tx.user.create({
          data: {
            hospitalId: hospital.id,
            email: `bed-patient-${index}-${randomUUID()}@example.test`,
            passwordHash: 'fixture-only-unused',
            role: UserRole.PATIENT,
            firstName: 'Bed',
            lastName: `Patient ${index}`,
            emailVerifiedAt: new Date(),
          },
          select: { id: true },
        });
        const patient = await tx.patient.create({ data: { hospitalId: hospital.id, userId: user.id }, select: { id: true } });
        return patient.id;
      }));
      const room = await tx.room.create({
        data: { hospitalId: hospital.id, code: `BED-${randomUUID().slice(0, 8)}` },
        select: { id: true },
      });
      const beds = await Promise.all(Array.from({ length: 5 }, (_, index) => tx.bed.create({
        data: { hospitalId: hospital.id, roomId: room.id, label: `B-${index}` },
        select: { id: true },
      })));

      const foreignHospital = await tx.hospital.create({
        data: { name: `Foreign Bed E2E ${randomUUID()}`, slug: `foreign-bed-e2e-${randomUUID()}`, timezone: 'UTC' },
        select: { id: true },
      });
      const foreignRoom = await tx.room.create({
        data: { hospitalId: foreignHospital.id, code: `FOREIGN-${randomUUID().slice(0, 8)}` },
        select: { id: true },
      });
      const foreignBed = await tx.bed.create({
        data: { hospitalId: foreignHospital.id, roomId: foreignRoom.id, label: 'FOREIGN-BED' },
        select: { id: true },
      });

      return {
        hospitalId: hospital.id,
        admin,
        patientIds: patients,
        bedIds: beds.map(({ id }) => id),
        foreignHospitalId: foreignHospital.id,
        foreignBedId: foreignBed.id,
      };
    });

    adminId = fixture.admin.id;
    hospitalId = fixture.hospitalId;
    patientIds = fixture.patientIds;
    bedIds = fixture.bedIds;
    foreignHospitalId = fixture.foreignHospitalId;
    foreignBedId = fixture.foreignBedId;
    adminToken = await jwt.signAsync({
      sub: fixture.admin.id,
      hospitalId: fixture.admin.hospitalId,
      role: fixture.admin.role,
      jti: randomUUID(),
      ver: '0',
    }, { secret: process.env.JWT_ACCESS_SECRET, expiresIn: '15m' });
  });

  afterAll(async () => {
    if (app) await app.close();
    if (originalEncryptionKey === undefined) delete process.env.CLINICAL_ENCRYPTION_KEY;
    else process.env.CLINICAL_ENCRYPTION_KEY = originalEncryptionKey;
    if (originalEncryptionVersion === undefined) delete process.env.CLINICAL_ENCRYPTION_KEY_VERSION;
    else process.env.CLINICAL_ENCRYPTION_KEY_VERSION = originalEncryptionVersion;
  });

  function assign(bedId: string, patientId: string) {
    return request(app.getHttpServer())
      .post(`/api/v1/hospitals/me/beds/${bedId}/assignments`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ patientId });
  }

  it('rejects duplicate active assignments, releases, and permits reassignment', async () => {
    const assigned = await assign(bedIds[0], patientIds[0]).expect(201);
    const assignmentId = assigned.body.data.id as string;

    await assign(bedIds[0], patientIds[1]).expect(409);
    await assign(bedIds[1], patientIds[0]).expect(409);
    const writeContext = {
      userId: adminId,
      actorHospitalId: hospitalId,
      hospitalId,
      role: UserRole.HOSPITAL_ADMIN,
      clientIp: '127.0.0.1',
      requestId: randomUUID(),
    };
    await expect(prisma.withWriteContext(writeContext, (tx) => tx.bedAssignment.create({ data: {
      hospitalId,
      bedId: bedIds[0],
      patientId: patientIds[1],
      assignedByUserId: adminId,
      startedAt: new Date(),
    } }))).rejects.toMatchObject({ code: 'P2002' });
    await expect(prisma.withWriteContext(writeContext, (tx) => tx.bedAssignment.create({ data: {
      hospitalId,
      bedId: bedIds[1],
      patientId: patientIds[0],
      assignedByUserId: adminId,
      startedAt: new Date(),
    } }))).rejects.toMatchObject({ code: 'P2002' });

    await request(app.getHttpServer())
      .post(`/api/v1/hospitals/me/beds/${bedIds[0]}/assignments/${assignmentId}/release`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(201);

    const reassignedBed = await assign(bedIds[0], patientIds[1]).expect(201);
    await request(app.getHttpServer())
      .post(`/api/v1/hospitals/me/beds/${bedIds[0]}/assignments/${assignmentId}/release`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(404);
    const reassignedPatient = await assign(bedIds[1], patientIds[0]).expect(201);
    expect(await prisma.bedAssignment.count({ where: { hospitalId, patientId: patientIds[0], endedAt: null } })).toBe(1);
    await request(app.getHttpServer())
      .post(`/api/v1/hospitals/me/beds/${bedIds[0]}/assignments/${reassignedBed.body.data.id}/release`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/v1/hospitals/me/beds/${bedIds[1]}/assignments/${reassignedPatient.body.data.id}/release`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(201);
  });

  it('allows only one concurrent assignment for the same bed or the same patient', async () => {
    const sameBedResponses = await Promise.all([
      assign(bedIds[2], patientIds[2]),
      assign(bedIds[2], patientIds[3]),
    ]);
    expect(sameBedResponses.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect(await prisma.bedAssignment.count({ where: { hospitalId, bedId: bedIds[2], endedAt: null } })).toBe(1);

    const samePatientResponses = await Promise.all([
      assign(bedIds[0], patientIds[4]),
      assign(bedIds[1], patientIds[4]),
    ]);
    expect(samePatientResponses.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect(await prisma.bedAssignment.count({ where: { hospitalId, patientId: patientIds[4], endedAt: null } })).toBe(1);
  });

  it('keeps bed assignment object access within the actor hospital', async () => {
    await assign(foreignBedId, patientIds[0]).expect(404);
    expect(await prisma.bedAssignment.count({ where: { hospitalId: foreignHospitalId, bedId: foreignBedId } })).toBe(0);
  });
});
