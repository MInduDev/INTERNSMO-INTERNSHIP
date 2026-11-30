import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { UserRole } from '@prisma/client';
import bcrypt from 'bcrypt';
import { randomBytes, randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AuthenticatedActor } from '../src/common/auth-types';
import { TenantAccessService } from '../src/common/tenant-access.service';
import { configureApp } from '../src/config/configure-app';
import { SYSTEM_ACTOR_ID } from '../src/common/system-actor';
import { PlatformBootstrapService } from '../src/modules/hospitals/platform-bootstrap.service';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import { RedisService } from '../src/modules/redis/redis.service';

jest.setTimeout(30_000);

interface OfficialBootstrapActor {
  id: string;
  hospitalId: string;
  platformHospitalSlug: string;
  email: string;
  firstName: string;
  lastName: string;
  canApproveLabReports: boolean;
}

describe('Hospital onboarding and platform audit (PostgreSQL + Redis)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let redis: RedisService;
  let jwt: JwtService;
  let tenantAccess: TenantAccessService;
  let platformActor: AuthenticatedActor;
  let platformHospitalId: string;
  let platformHospitalSlug = '';
  let platformToken: string;
  let customerHospitalId = '';
  let customerHospitalSlug = '';
  let initialAdminId = '';
  let initialAdminEmail = 'phase21-initial-admin@example.test';
  let initialAdminToken = '';
  let initialAdminPassword = '';
  let doctorUserId = '';
  let doctorPassword = '';
  const customerSlug = 'phase21-onboarding-fixture';

  function assertIsolatedTestTargets(): void {
    let database: URL;
    let redisUrl: URL;
    try {
      database = new URL(process.env.DATABASE_URL ?? '');
      redisUrl = new URL(process.env.REDIS_URL ?? '');
    } catch {
      throw new Error('Hospital E2E requires the guarded isolated test database and Redis endpoints');
    }
    if (
      !['postgres:', 'postgresql:'].includes(database.protocol)
      || database.hostname !== '127.0.0.1'
      || database.port !== '25432'
      || database.pathname !== '/medcore_test'
      || redisUrl.protocol !== 'redis:'
      || redisUrl.hostname !== '127.0.0.1'
      || redisUrl.port !== '26379'
      || redisUrl.pathname !== '/0'
    ) {
      throw new Error('Hospital E2E may only use medcore_test at 127.0.0.1:25432 and isolated Redis at 127.0.0.1:26379');
    }
  }

  async function findPlatformSuperAdmin() {
    return prisma.withWriteContext({ systemJob: true }, async (tx) => {
      const actors = await tx.$queryRaw<OfficialBootstrapActor[]>`
        SELECT u."id", u."hospitalId", h."slug" AS "platformHospitalSlug", u."email",
               u."firstName", u."lastName", u."canApproveLabReports"
          FROM "User" u
          JOIN "Hospital" h ON h."id" = u."hospitalId"
         WHERE h."isPlatformTenant" = true AND h."isActive" = true
           AND u."role" = 'SUPER_ADMIN'::"UserRole" AND u."isActive" = true
         ORDER BY u."createdAt" ASC, u."id" ASC
         LIMIT 1`;
      return actors[0] ?? null;
    });
  }

  async function clearSessions(userId: string): Promise<void> {
    let cursor = '0';
    do {
      const [next, keys] = await redis.client.scan(cursor, 'MATCH', `rt:${userId}:*`, 'COUNT', 100);
      cursor = next;
      if (keys.length) await redis.client.del(...keys);
    } while (cursor !== '0');
    await redis.client.del(`user:token-version:${userId}`);
  }

  beforeAll(async () => {
    assertIsolatedTestTargets();
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    redis = app.get(RedisService);
    jwt = app.get(JwtService);
    tenantAccess = app.get(TenantAccessService);

    let root = await findPlatformSuperAdmin();
    if (!root) {
      const config = app.get(ConfigService);
      config.set('BOOTSTRAP_SUPER_ADMIN_EMAIL', 'platform-bootstrap-e2e@example.test');
      config.set('BOOTSTRAP_SUPER_ADMIN_PASSWORD', randomBytes(32).toString('base64url'));
      config.set('BOOTSTRAP_SUPER_ADMIN_FIRST_NAME', 'Platform');
      config.set('BOOTSTRAP_SUPER_ADMIN_LAST_NAME', 'E2E Bootstrap');
      config.set('BOOTSTRAP_PLATFORM_HOSPITAL_NAME', 'MedCore E2E Platform');
      config.set('BOOTSTRAP_PLATFORM_HOSPITAL_SLUG', 'medcore-e2e-platform');
      config.set('BOOTSTRAP_PLATFORM_HOSPITAL_TIMEZONE', 'UTC');
      await app.get(PlatformBootstrapService).bootstrap();
      root = await findPlatformSuperAdmin();
    }
    if (!root) throw new Error('The official platform bootstrap did not produce an active test Super Admin');
    platformHospitalId = root.hospitalId;
    platformHospitalSlug = root.platformHospitalSlug;
    const systemActor = await prisma.withWriteContext({ systemJob: true, hospitalId: platformHospitalId }, (tx) =>
      tx.user.findFirst({ where: { id: SYSTEM_ACTOR_ID }, select: { id: true } }),
    );
    if (!systemActor) {
      await prisma.withWriteContext({ systemJob: true, hospitalId: platformHospitalId }, async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.actor_user_id', ${SYSTEM_ACTOR_ID}, true)`;
        await tx.user.create({ data: {
          id: SYSTEM_ACTOR_ID,
          hospitalId: platformHospitalId,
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
    platformActor = {
      userId: root.id, hospitalId: root.hospitalId, role: UserRole.SUPER_ADMIN,
      tokenId: randomUUID(), tokenVersion: '0', tokenExpiresAt: Math.floor(Date.now() / 1000) + 900,
      email: root.email, firstName: root.firstName, lastName: root.lastName, canApproveLabReports: root.canApproveLabReports,
    };
    platformToken = await jwt.signAsync({
      sub: root.id, hospitalId: root.hospitalId, role: UserRole.SUPER_ADMIN,
      jti: platformActor.tokenId, ver: '0',
    }, { secret: process.env.JWT_ACCESS_SECRET, expiresIn: '15m' });
  });

  afterAll(async () => {
    if (redis && initialAdminId) await clearSessions(initialAdminId);
    if (redis && doctorUserId) await clearSessions(doctorUserId);
    if (app) await app.close();
  });

  it('lets only the platform Super Admin onboard a customer hospital and records distinct actor and target tenants', async () => {
    const existing = await prisma.hospital.findFirst({ where: { slug: customerSlug, isPlatformTenant: false }, select: { id: true, slug: true } });
    let invitationToken: string | undefined;
    if (!existing) {
      const response = await request(app.getHttpServer()).post('/api/v1/hospitals').set('Authorization', `Bearer ${platformToken}`).send({
        name: 'Phase 2.1 Onboarding Fixture', slug: customerSlug, timezone: 'Asia/Kolkata',
        adminEmail: initialAdminEmail, adminFirstName: 'Fixture', adminLastName: 'Administrator',
      }).expect(201);
      customerHospitalId = response.body.data.id;
      customerHospitalSlug = response.body.data.slug;
      initialAdminId = response.body.data.initialAdmin.id;
      invitationToken = response.body.data.invitationToken;
      expect(response.body.data.initialAdmin.role).toBe('HOSPITAL_ADMIN');
      expect(invitationToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    } else {
      customerHospitalId = existing.id;
      customerHospitalSlug = existing.slug;
      const admin = await prisma.user.findFirstOrThrow({ where: { hospitalId: existing.id, emailNormalized: initialAdminEmail }, select: { id: true } });
      initialAdminId = admin.id;
    }

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { hospitalId: customerHospitalId, targetType: 'HospitalOnboarding', targetId: customerHospitalId },
      select: { hospitalId: true, actorUserId: true, actor: { select: { hospitalId: true, role: true } } },
    });
    expect(audit.hospitalId).toBe(customerHospitalId);
    expect(audit.actorUserId).toBe(platformActor.userId);
    expect(audit.actor).toMatchObject({ hospitalId: platformHospitalId, role: UserRole.SUPER_ADMIN });

    const listed = await request(app.getHttpServer()).get('/api/v1/hospitals').set('Authorization', `Bearer ${platformToken}`).expect(200);
    expect(listed.body.data.some((hospital: { id: string }) => hospital.id === platformHospitalId)).toBe(false);
    expect(listed.body.data.some((hospital: { id: string }) => hospital.id === customerHospitalId)).toBe(true);
    const platformSummary = await request(app.getHttpServer())
      .get('/api/v1/hospitals/platform-summary')
      .set('Authorization', `Bearer ${platformToken}`)
      .expect(200);
    expect(platformSummary.body.data).toMatchObject({
      customerHospitals: expect.any(Number),
      activeHospitals: expect.any(Number),
      totalUsers: expect.any(Number),
      activeUsers: expect.any(Number),
      patients: expect.any(Number),
    });
    expect(platformSummary.body.data.customerHospitals).toBeGreaterThanOrEqual(1);
    const config = app.get(ConfigService);
    config.set('SMTP_HOST', 'e2e-disabled-provider');
    config.set('SMTP_FROM_EMAIL', 'e2e@example.test');
    await request(app.getHttpServer()).post('/api/v1/auth/register').send({
      hospitalSlug: platformHospitalSlug, email: `platform-patient-${randomUUID()}@example.test`,
      password: `Phase21-${randomUUID()}-Patient!`, firstName: 'Platform', lastName: 'Patient',
    }).expect(404);
    await request(app.getHttpServer()).get('/api/v1/hospitals').expect(401);
    await request(app.getHttpServer()).post('/api/v1/hospitals').set('Authorization', `Bearer ${platformToken}`).send({
      name: 'Duplicate Fixture', slug: customerSlug, timezone: 'Asia/Kolkata',
      adminEmail: `duplicate-${randomUUID()}@example.test`, adminFirstName: 'Duplicate', adminLastName: 'User',
    }).expect(409);

    if (invitationToken) {
      initialAdminPassword = `Phase21-${randomUUID()}-Admin!`;
      await request(app.getHttpServer()).post('/api/v1/auth/accept-invitation').send({ token: invitationToken, password: initialAdminPassword }).expect(200);
      await request(app.getHttpServer()).post('/api/v1/auth/accept-invitation').send({ token: invitationToken, password: initialAdminPassword }).expect(401);
    }
  });

  it('provisions same-tenant staff by a one-time invitation and rejects privileged or cross-hospital assignment', async () => {
    initialAdminPassword ||= `Phase21-${randomUUID()}-Admin!`;
    if (!initialAdminEmail) initialAdminEmail = 'phase21-initial-admin@example.test';
    const adminHash = await bcrypt.hash(initialAdminPassword, 12);
    await prisma.withWriteContext({ systemJob: true }, (tx) => tx.user.update({
      where: { id: initialAdminId, hospitalId: customerHospitalId }, data: { passwordHash: adminHash, emailVerifiedAt: new Date(), isActive: true },
    }));
    const adminLogin = await request(app.getHttpServer()).post('/api/v1/auth/login').send({
      hospitalSlug: customerHospitalSlug, email: initialAdminEmail, password: initialAdminPassword,
    }).expect(200);
    initialAdminToken = adminLogin.body.data.accessToken;
    const csrfToken = adminLogin.body.data.csrfToken as string;
    const originalRefreshCookie = String(adminLogin.headers['set-cookie'][0]).split(';')[0];
    const refreshCookies = `${originalRefreshCookie}; medcore_csrf=${csrfToken}`;
    expect(csrfToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(String(adminLogin.headers['set-cookie'][0])).toContain('SameSite=Strict');
    await request(app.getHttpServer()).post('/api/v1/auth/refresh')
      .set('Cookie', refreshCookies)
      .expect(403);
    await request(app.getHttpServer()).post('/api/v1/auth/refresh')
      .set('Cookie', refreshCookies)
      .set('X-CSRF-Token', 'invalid-csrf-token')
      .expect(403);
    const refreshed = await request(app.getHttpServer()).post('/api/v1/auth/refresh')
      .set('Cookie', refreshCookies)
      .set('X-CSRF-Token', csrfToken)
      .expect(200);
    expect(refreshed.body.data.csrfToken).toBe(csrfToken);
    expect(String(refreshed.headers['set-cookie'][0]).split(';')[0]).not.toBe(originalRefreshCookie);
    initialAdminToken = refreshed.body.data.accessToken;
    await request(app.getHttpServer()).post('/api/v1/auth/refresh')
      .set('Cookie', refreshCookies)
      .set('X-CSRF-Token', csrfToken)
      .expect(401);
    const admin = await prisma.user.findFirstOrThrow({
      where: { id: initialAdminId, hospitalId: customerHospitalId },
      select: { id: true, hospitalId: true, role: true, email: true, firstName: true, lastName: true, canApproveLabReports: true },
    });
    const doctorEmail = 'phase21-doctor-fixture@example.test';
    const existingDoctor = await prisma.user.findFirst({ where: { hospitalId: customerHospitalId, emailNormalized: doctorEmail }, select: { id: true } });
    let invitationToken: string | undefined;
    if (!existingDoctor) {
      const provisioned = await request(app.getHttpServer()).post(`/api/v1/hospitals/${customerHospitalId}/staff`)
        .set('Authorization', `Bearer ${initialAdminToken}`)
        .send({ email: doctorEmail, firstName: 'Fixture', lastName: 'Doctor', role: 'DOCTOR' }).expect(201);
      doctorUserId = provisioned.body.data.id;
      invitationToken = provisioned.body.data.invitationToken;
      expect(provisioned.body.data.hospitalId).toBe(customerHospitalId);
      expect(provisioned.body.data.role).toBe('DOCTOR');
    } else doctorUserId = existingDoctor.id;

    doctorPassword = `Phase21-${randomUUID()}-Doctor!`;
    if (invitationToken) {
      await request(app.getHttpServer()).post('/api/v1/auth/accept-invitation')
        .send({ token: invitationToken, password: doctorPassword }).expect(200);
    } else {
      await prisma.withWriteContext({ systemJob: true }, (tx) => tx.user.update({
        where: { id: doctorUserId, hospitalId: customerHospitalId },
        data: { passwordHash: bcrypt.hashSync(doctorPassword, 12), emailVerifiedAt: new Date(), isActive: true },
      }));
    }
    const doctorLogin = await request(app.getHttpServer()).post('/api/v1/auth/login').send({
      hospitalSlug: customerHospitalSlug, email: doctorEmail, password: doctorPassword,
    }).expect(200);
    expect(doctorLogin.body.data.accessToken).toBeTruthy();

    const createdAudit = await prisma.auditLog.findFirstOrThrow({
      where: { hospitalId: customerHospitalId, targetType: 'User', targetId: doctorUserId },
      select: { actorUserId: true, actor: { select: { hospitalId: true, role: true } } },
    });
    expect(createdAudit.actorUserId).toBe(admin.id);
    expect(createdAudit.actor).toMatchObject({ hospitalId: customerHospitalId, role: UserRole.HOSPITAL_ADMIN });

    await request(app.getHttpServer()).post(`/api/v1/hospitals/${customerHospitalId}/staff`)
      .set('Authorization', `Bearer ${initialAdminToken}`)
      .send({ email: `escalation-${randomUUID()}@example.test`, firstName: 'Invalid', lastName: 'Admin', role: 'SUPER_ADMIN' }).expect(403);
    await request(app.getHttpServer()).post(`/api/v1/hospitals/${customerHospitalId}/staff`)
      .set('Authorization', `Bearer ${initialAdminToken}`)
      .send({ email: `escalation-${randomUUID()}@example.test`, firstName: 'Invalid', lastName: 'Admin', role: 'HOSPITAL_ADMIN' }).expect(403);
    await request(app.getHttpServer()).post(`/api/v1/hospitals/${platformHospitalId}/staff`)
      .set('Authorization', `Bearer ${initialAdminToken}`)
      .send({ email: `cross-tenant-${randomUUID()}@example.test`, firstName: 'Invalid', lastName: 'Scope', role: 'DOCTOR' }).expect(403);
    await request(app.getHttpServer()).get('/api/v1/hospitals').set('Authorization', `Bearer ${initialAdminToken}`).expect(403);

    const adminActor: AuthenticatedActor = {
      userId: admin.id, hospitalId: customerHospitalId, role: UserRole.HOSPITAL_ADMIN,
      tokenId: randomUUID(), tokenVersion: '0', tokenExpiresAt: Math.floor(Date.now() / 1000) + 60,
      email: admin.email, firstName: admin.firstName, lastName: admin.lastName, canApproveLabReports: admin.canApproveLabReports,
    };
    expect(() => tenantAccess.tenantWhere(adminActor, platformHospitalId, {})).toThrow();
  });

  it('rejects forged audit actors and prevents ordinary audit edits or deletes', async () => {
    const admin = await prisma.user.findFirstOrThrow({ where: { id: initialAdminId, hospitalId: customerHospitalId }, select: { id: true } });
    const systemActor = await prisma.user.findFirstOrThrow({
      where: { id: SYSTEM_ACTOR_ID, hospitalId: platformHospitalId },
      select: { id: true, role: true, isActive: true, email: true },
    });
    expect(systemActor).toMatchObject({ role: UserRole.SYSTEM, isActive: true, email: 'system@medcore.invalid' });
    await request(app.getHttpServer()).post('/api/v1/auth/login').send({
      hospitalSlug: platformHospitalSlug, email: systemActor.email, password: 'not-a-system-login',
    }).expect(401);

    const systemAuditTargetId = randomUUID();
    const systemAudit = await prisma.withWriteContext({ userId: SYSTEM_ACTOR_ID, systemJob: true }, async (tx) => {
      const [{ clientIp }] = await tx.$queryRaw<Array<{ clientIp: string | null }>>`
        SELECT inet_client_addr()::text AS "clientIp"
      `;
      return tx.auditLog.create({ data: {
        hospitalId: customerHospitalId, actorUserId: SYSTEM_ACTOR_ID, action: 'CREATE',
        targetType: 'Phase4SystemAuditTest', targetId: systemAuditTargetId,
        ipAddress: clientIp, occurredAt: new Date(),
      } });
    });
    const attributedSystemAudit = await prisma.auditLog.findFirstOrThrow({
      where: { hospitalId: customerHospitalId, id: systemAudit.id },
      include: { actor: { select: { id: true, role: true } } },
    });
    expect(attributedSystemAudit).toMatchObject({
      actorUserId: SYSTEM_ACTOR_ID,
      targetId: systemAuditTargetId,
      actor: { id: SYSTEM_ACTOR_ID, role: UserRole.SYSTEM },
    });
    expect(attributedSystemAudit.occurredAt.getTime()).toBeGreaterThan(0);
    if (attributedSystemAudit.ipAddress) expect(isIP(attributedSystemAudit.ipAddress)).toBeGreaterThan(0);

    const onboardingAudit = await prisma.auditLog.findFirstOrThrow({
      where: { hospitalId: customerHospitalId, targetType: 'HospitalOnboarding', targetId: customerHospitalId }, select: { id: true },
    });
    const writeContext = { userId: admin.id, hospitalId: customerHospitalId, clientIp: '127.0.0.1' };
    await expect(prisma.withWriteContext(writeContext, (tx) => tx.auditLog.create({ data: {
      id: randomUUID(), hospitalId: customerHospitalId, actorUserId: platformActor.userId, action: 'CREATE',
      targetType: 'ForgedActor', targetId: randomUUID(), occurredAt: new Date(),
    } }))).rejects.toThrow();
    await expect(prisma.withWriteContext(writeContext, (tx) => tx.auditLog.update({
      where: { hospitalId_id: { hospitalId: customerHospitalId, id: onboardingAudit.id } }, data: { targetType: 'Tampered' },
    }))).rejects.toThrow();
    await expect(prisma.withWriteContext(writeContext, (tx) => tx.auditLog.delete({
      where: { hospitalId_id: { hospitalId: customerHospitalId, id: onboardingAudit.id } },
    }))).rejects.toThrow();
  });
});
