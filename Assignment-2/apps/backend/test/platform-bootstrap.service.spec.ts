import { UserRole } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { SYSTEM_ACTOR_ID } from '../src/common/system-actor';
import { PlatformBootstrapService } from '../src/modules/hospitals/platform-bootstrap.service';

describe('PlatformBootstrapService SYSTEM audit attribution', () => {
  const settings: Record<string, string> = {
    BOOTSTRAP_SUPER_ADMIN_EMAIL: 'bootstrap@example.test',
    BOOTSTRAP_SUPER_ADMIN_PASSWORD: 'test-bootstrap-password-only',
    BOOTSTRAP_SUPER_ADMIN_FIRST_NAME: 'Platform',
    BOOTSTRAP_SUPER_ADMIN_LAST_NAME: 'Bootstrap',
    BOOTSTRAP_PLATFORM_HOSPITAL_NAME: 'Test Platform',
    BOOTSTRAP_PLATFORM_HOSPITAL_SLUG: 'test-platform',
    BOOTSTRAP_PLATFORM_HOSPITAL_TIMEZONE: 'UTC',
  };

  function createService(
    existingAdmin?: { id: string; hospitalId: string; emailNormalized: string; isActive: boolean },
    platformHospitalId = randomUUID(),
  ) {
    const platform = { id: platformHospitalId, name: settings.BOOTSTRAP_PLATFORM_HOSPITAL_NAME, slug: settings.BOOTSTRAP_PLATFORM_HOSPITAL_SLUG, timezone: 'UTC' };
    const writes: Array<Record<string, unknown>> = [];
    let rawCall = 0;
    const tx = {
      $queryRaw: jest.fn(async () => {
        rawCall += 1;
        if (rawCall === 1) return [{ locked: true }];
        if (rawCall === 2) return existingAdmin ? [existingAdmin] : [];
        if (rawCall === 3) return existingAdmin ? [platform] : [];
        return [{ clientIp: null }];
      }),
      $executeRaw: jest.fn(async () => 1),
      hospital: { create: jest.fn(async () => platform) },
      user: {
        findFirst: jest.fn(async () => null),
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          writes.push(data);
          return data;
        }),
      },
      auditLog: {
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          writes.push(data);
          return data;
        }),
      },
    };
    const prisma = {
      withWriteContext: jest.fn(async (_context: unknown, callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx)),
    };
    const config = { get: jest.fn((name: string) => settings[name]) };
    return {
      service: new PlatformBootstrapService(prisma as never, config as unknown as ConfigService),
      tx,
      writes,
      platform,
    };
  }

  it('creates a SYSTEM principal and attributes first-run bootstrap audit with an available timestamp and no fabricated IP', async () => {
    const { service, tx, writes, platform } = createService();
    const result = await service.bootstrap();

    expect(result).toMatchObject({ created: true, platformHospitalId: platform.id });
    expect(tx.user.create).toHaveBeenCalledTimes(2);
    expect(writes[0]).toMatchObject({
      id: SYSTEM_ACTOR_ID,
      hospitalId: platform.id,
      email: 'system@medcore.invalid',
      role: UserRole.SYSTEM,
      isActive: true,
      emailVerifiedAt: null,
    });
    const bootstrapAudit = writes.find((record) => record.targetType === 'PlatformBootstrap');
    expect(bootstrapAudit).toMatchObject({
      hospitalId: platform.id,
      actorUserId: SYSTEM_ACTOR_ID,
      action: 'CREATE',
      targetId: platform.id,
      ipAddress: null,
    });
    expect(bootstrapAudit?.occurredAt).toBeInstanceOf(Date);
  });

  it('does not duplicate bootstrap writes when rerun with the existing administrator and SYSTEM principal', async () => {
    const platformHospitalId = randomUUID();
    const { service, tx } = createService({
      id: randomUUID(),
      hospitalId: platformHospitalId,
      emailNormalized: settings.BOOTSTRAP_SUPER_ADMIN_EMAIL,
      isActive: true,
    }, platformHospitalId);
    tx.$queryRaw.mockImplementation(async () => {
      const callNumber = tx.$queryRaw.mock.calls.length;
      if (callNumber === 1) return [{ locked: true }];
      if (callNumber === 2) return [{
        id: 'existing-admin',
        hospitalId: platformHospitalId,
        emailNormalized: settings.BOOTSTRAP_SUPER_ADMIN_EMAIL,
        isActive: true,
      }];
      if (callNumber === 3) return [{
        id: platformHospitalId,
        name: settings.BOOTSTRAP_PLATFORM_HOSPITAL_NAME,
        slug: settings.BOOTSTRAP_PLATFORM_HOSPITAL_SLUG,
        timezone: 'UTC',
      }];
      return [];
    });
    tx.user.findFirst.mockResolvedValue({ id: SYSTEM_ACTOR_ID, role: UserRole.SYSTEM, isActive: true } as never);

    await expect(service.bootstrap()).resolves.toMatchObject({
      created: false,
      platformHospitalId,
      superAdminId: 'existing-admin',
    });
    expect(tx.user.create).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });
});
