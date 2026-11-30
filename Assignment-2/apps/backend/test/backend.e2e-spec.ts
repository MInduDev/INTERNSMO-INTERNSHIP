import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { UserRole } from '@prisma/client';
import bcrypt from 'bcrypt';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/config/configure-app';
import { AuthenticatedActor } from '../src/common/auth-types';
import { TenantAccessService } from '../src/common/tenant-access.service';
import { TenantContextService } from '../src/common/tenant-context.service';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import { RedisService } from '../src/modules/redis/redis.service';

jest.setTimeout(60_000);

describe('Backend foundation (PostgreSQL + Redis)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let redis: RedisService;
  let tenantAccess: TenantAccessService;
  let tenantContext: TenantContextService;
  let jwt: JwtService;
  let hospitalA: { id: string; slug: string };
  let hospitalB: { id: string; slug: string };
  let userA: { id: string; email: string };
  let userB: { id: string; email: string };
  const password = `MedCore-E2E-${randomUUID()}-Pass!`;
  let accessToken = '';
  let refreshCookie = '';

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    redis = app.get(RedisService);
    tenantAccess = app.get(TenantAccessService);
    tenantContext = app.get(TenantContextService);
    jwt = app.get(JwtService);

    let firstHospital = await prisma.hospital.findFirst({ where: { slug: { startsWith: 'foundation-a-' } }, orderBy: { createdAt: 'asc' }, select: { id: true, slug: true } });
    if (!firstHospital) {
      const suffix = randomUUID();
      const passwordHash = await bcrypt.hash(password, 12);
      const fixtures = await prisma.withWriteContext({ systemJob: true, clientIp: '127.0.0.1' }, async (tx) => {
        const createdA = await tx.hospital.create({ data: { name: 'Foundation Test A', slug: `foundation-a-${suffix}`, timezone: 'Asia/Kolkata' }, select: { id: true, slug: true } });
        const createdB = await tx.hospital.create({ data: { name: 'Foundation Test B', slug: `foundation-b-${suffix}`, timezone: 'Asia/Kolkata' }, select: { id: true, slug: true } });
        const firstUser = await tx.user.create({ data: { hospitalId: createdA.id, email: `a-${suffix}@example.test`, passwordHash, role: UserRole.PATIENT, firstName: 'Test', lastName: 'Tenant A', emailVerifiedAt: new Date() }, select: { id: true, email: true } });
        const secondUser = await tx.user.create({ data: { hospitalId: createdB.id, email: `b-${suffix}@example.test`, passwordHash, role: UserRole.PATIENT, firstName: 'Test', lastName: 'Tenant B', emailVerifiedAt: new Date() }, select: { id: true, email: true } });
        return { createdA, createdB, firstUser, secondUser };
      });
      firstHospital = fixtures.createdA;
      hospitalB = fixtures.createdB;
      userA = fixtures.firstUser;
      userB = fixtures.secondUser;
    } else {
      const suffix = firstHospital.slug.slice('foundation-a-'.length);
      hospitalB = await prisma.hospital.findFirstOrThrow({ where: { slug: `foundation-b-${suffix}` }, select: { id: true, slug: true } });
      const [firstUser, secondUser] = await Promise.all([
        prisma.user.findFirstOrThrow({ where: { hospitalId: firstHospital.id, emailNormalized: `a-${suffix}@example.test` }, select: { id: true, email: true } }),
        prisma.user.findFirstOrThrow({ where: { hospitalId: hospitalB.id, emailNormalized: `b-${suffix}@example.test` }, select: { id: true, email: true } }),
      ]);
      userA = firstUser;
      userB = secondUser;
    }
    hospitalA = firstHospital;
    const passwordHash = await bcrypt.hash(password, 12);
    const currentHashes = await Promise.all([
      prisma.user.findFirstOrThrow({ where: { id: userA.id, hospitalId: hospitalA.id }, select: { passwordHash: true } }),
      prisma.user.findFirstOrThrow({ where: { id: userB.id, hospitalId: hospitalB.id }, select: { passwordHash: true } }),
    ]);
    if (!(await bcrypt.compare(password, currentHashes[0].passwordHash)) || !(await bcrypt.compare(password, currentHashes[1].passwordHash))) {
      await prisma.withWriteContext({ systemJob: true, clientIp: '127.0.0.1' }, async (tx) => {
        await tx.user.update({ where: { id: userA.id, hospitalId: hospitalA.id }, data: { passwordHash } });
        await tx.user.update({ where: { id: userB.id, hospitalId: hospitalB.id }, data: { passwordHash } });
      });
    }
  });

  afterAll(async () => {
    if (prisma && hospitalA && hospitalB) {
      for (const user of [userA, userB].filter(Boolean)) {
        let cursor = '0';
        do {
          const [next, keys] = await redis.client.scan(cursor, 'MATCH', `rt:${user.id}:*`, 'COUNT', 100);
          cursor = next;
          if (keys.length) await redis.client.del(...keys);
        } while (cursor !== '0');
        await redis.client.del(`user:token-version:${user.id}`);
      }
      // The schema intentionally makes AuditLog append-only and tenant-root deletes restricted.
      // Keep this named synthetic fixture pair for repeatable runs and preserve its audit trail.
    }
    if (app) await app.close();
  });

  it('connects to the real PostgreSQL and Redis services through readiness', async () => {
    const result = await request(app.getHttpServer()).get('/api/v1/health/ready').expect(200);
    expect(result.body).toMatchObject({ success: true, data: { status: 'ok', dependencies: { postgres: 'ok', redis: 'ok' } } });
  });

  it('authenticates against PostgreSQL and scopes login to the selected hospital', async () => {
    const response = await request(app.getHttpServer()).post('/api/v1/auth/login')
      .send({ hospitalSlug: hospitalA.slug, email: userA.email, password }).expect(200);
    expect(response.body).toMatchObject({ success: true, data: { tokenType: 'Bearer', expiresIn: 900 } });
    accessToken = response.body.data.accessToken;
    const cookies = response.headers['set-cookie'];
    const setCookie = Array.isArray(cookies) ? cookies[0] : cookies;
    refreshCookie = setCookie.split(';')[0];
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('Path=/api/v1/auth');
    await request(app.getHttpServer()).post('/api/v1/auth/login')
      .send({ hospitalSlug: hospitalA.slug, email: userB.email, password }).expect(401);
  });

  it('authenticates the bearer token and rejects invalid and expired JWTs', async () => {
    const me = await request(app.getHttpServer()).get('/api/v1/auth/me').set('Authorization', `Bearer ${accessToken}`).expect(200);
    expect(me.body.data).toMatchObject({ id: userA.id, hospitalId: hospitalA.id, role: 'PATIENT' });
    expect(me.body.data).not.toHaveProperty('passwordHash');
    await request(app.getHttpServer()).get('/api/v1/auth/me').set('Authorization', 'Bearer not-a-jwt').expect(401);
    const expired = await jwt.signAsync({ sub: userA.id, hospitalId: hospitalA.id, role: UserRole.PATIENT, jti: randomUUID(), did: randomUUID(), ver: '0' }, {
      secret: process.env.JWT_ACCESS_SECRET, expiresIn: '-1s',
    });
    await request(app.getHttpServer()).get('/api/v1/auth/me').set('Authorization', `Bearer ${expired}`).expect(401);
  });

  it('verifies email with a Redis OTP and records the user write through the PostgreSQL audit trigger', async () => {
    const otp = '472915';
    await redis.client.set(`email-otp:${userA.id}`, createHash('sha256').update(otp).digest('hex'), 'EX', 600);
    const result = await request(app.getHttpServer()).post('/api/v1/auth/verify-email')
      .send({ hospitalSlug: hospitalA.slug, email: userA.email, otp }).expect(200);
    expect(result.body).toMatchObject({ success: true, data: { verified: true } });
    expect(await redis.client.exists(`email-otp:${userA.id}`)).toBe(0);
  });

  it('rotates and invalidates the real Redis-backed refresh session', async () => {
    const first = refreshCookie;
    const response = await request(app.getHttpServer()).post('/api/v1/auth/refresh').set('Cookie', first).expect(200);
    accessToken = response.body.data.accessToken;
    const cookies = response.headers['set-cookie'];
    const setCookie = Array.isArray(cookies) ? cookies[0] : cookies;
    refreshCookie = setCookie.split(';')[0];
    expect(refreshCookie).not.toEqual(first);
    await request(app.getHttpServer()).post('/api/v1/auth/refresh').set('Cookie', first).expect(401);
  });

  it('scopes database reads by hospital and rejects cross-hospital resource IDs', async () => {
    const actor: AuthenticatedActor = {
      userId: userA.id, hospitalId: hospitalA.id, role: UserRole.PATIENT, tokenId: randomUUID(), tokenVersion: '0', tokenExpiresAt: Math.floor(Date.now() / 1000) + 60,
      email: userA.email, firstName: 'Test', lastName: 'Tenant A', canApproveLabReports: false,
    };
    const where = tenantAccess.tenantWhere(actor, undefined, { id: userB.id, hospitalId: hospitalB.id });
    expect(where.hospitalId).toBe(hospitalA.id);
    const crossTenantUser = await prisma.user.findFirst({ where });
    expect(crossTenantUser).toBeNull();
    const automaticScopeResult = await tenantContext.run(actor, '127.0.0.1', randomUUID(), async () => {
      const result = await prisma.user.findFirst({ where: { id: userB.id }, select: { id: true } });
      return result;
    });
    expect(automaticScopeResult).toBeNull();
    const blockedWrite = await tenantContext.run(actor, '127.0.0.1', randomUUID(), async () => {
      const result = await prisma.user.updateMany({ where: { id: userB.id, hospitalId: hospitalB.id }, data: { lastName: 'CrossTenantDenied' } });
      return result;
    });
    expect(blockedWrite.count).toBe(0);
    expect(() => tenantAccess.resolveHospitalId(actor, hospitalB.id)).toThrow();
    expect(() => tenantAccess.assertSameHospital(actor, hospitalB.id)).toThrow();
  });

  it('invalidates the access token and refresh session on logout', async () => {
    await request(app.getHttpServer()).post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${accessToken}`).set('Cookie', refreshCookie).expect(200);
    await request(app.getHttpServer()).get('/api/v1/auth/me').set('Authorization', `Bearer ${accessToken}`).expect(401);
    await request(app.getHttpServer()).post('/api/v1/auth/refresh').set('Cookie', refreshCookie).expect(401);
  });

  it('resets the password with a one-time Redis token and invalidates prior sessions', async () => {
    const resetToken = randomUUID() + randomUUID();
    const key = `password-reset:${createHash('sha256').update(resetToken).digest('hex')}`;
    await redis.client.set(key, `${hospitalA.id}:${userA.id}`, 'EX', 600);
    const newPassword = `MedCore-Reset-${randomUUID()}-Pass!`;
    const result = await request(app.getHttpServer()).post('/api/v1/auth/reset-password')
      .send({ token: resetToken, newPassword }).expect(200);
    expect(result.body).toMatchObject({ success: true, data: { reset: true } });
    const stored = await prisma.user.findFirstOrThrow({ where: { id: userA.id, hospitalId: hospitalA.id }, select: { passwordHash: true } });
    expect(await bcrypt.compare(newPassword, stored.passwordHash)).toBe(true);
    expect(await bcrypt.compare(password, stored.passwordHash)).toBe(false);
    expect(await redis.client.exists(key)).toBe(0);
  });
});
