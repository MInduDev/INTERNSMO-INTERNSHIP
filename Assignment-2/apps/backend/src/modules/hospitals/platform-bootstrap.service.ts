import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, UserRole } from '@prisma/client';
import bcrypt from 'bcrypt';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { SYSTEM_ACTOR_ID } from '../../common/system-actor';

interface BootstrapUser { id: string; hospitalId: string; emailNormalized: string; isActive: boolean }
interface PlatformHospital { id: string; name: string; slug: string; timezone: string }

@Injectable()
export class PlatformBootstrapService {
  private readonly logger = new Logger(PlatformBootstrapService.name);

  constructor(private readonly prisma: PrismaService, private readonly config: ConfigService) {}

  async bootstrap(): Promise<{ created: boolean; credentialsSynced: boolean; platformHospitalId: string; superAdminId: string }> {
    const email = this.required('BOOTSTRAP_SUPER_ADMIN_EMAIL').trim();
    const password = this.required('BOOTSTRAP_SUPER_ADMIN_PASSWORD');
    const firstName = this.required('BOOTSTRAP_SUPER_ADMIN_FIRST_NAME').trim();
    const lastName = this.required('BOOTSTRAP_SUPER_ADMIN_LAST_NAME').trim();
    const hospitalName = this.required('BOOTSTRAP_PLATFORM_HOSPITAL_NAME').trim();
    const hospitalSlug = this.required('BOOTSTRAP_PLATFORM_HOSPITAL_SLUG').trim().toLowerCase();
    const timezone = this.required('BOOTSTRAP_PLATFORM_HOSPITAL_TIMEZONE').trim();

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 320) throw new Error('BOOTSTRAP_SUPER_ADMIN_EMAIL must be a valid email address');
    if (password.length < 12 || Buffer.byteLength(password, 'utf8') > 72) throw new Error('BOOTSTRAP_SUPER_ADMIN_PASSWORD must be 12 to 72 UTF-8 bytes');
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(hospitalSlug) || hospitalSlug.length > 100) throw new Error('BOOTSTRAP_PLATFORM_HOSPITAL_SLUG must be a lowercase slug');
    try { new Intl.DateTimeFormat('en', { timeZone: timezone }); }
    catch { throw new Error('BOOTSTRAP_PLATFORM_HOSPITAL_TIMEZONE must be a supported IANA time zone'); }

    const emailNormalized = email.toLowerCase();
    const passwordHash = await bcrypt.hash(password, 12);
    return this.prisma.withWriteContext({ systemJob: true }, async (tx) => {
      await tx.$queryRaw`WITH lock_result AS MATERIALIZED (SELECT pg_advisory_xact_lock(741903, 2)) SELECT true AS locked FROM lock_result`;
      const admins = await tx.$queryRaw<BootstrapUser[]>`
        SELECT u."id", u."hospitalId", u."emailNormalized", u."isActive"
          FROM "User" u WHERE u."role" = 'SUPER_ADMIN'::"UserRole"
           AND u."isActive" = true AND u."deletedAt" IS NULL
         ORDER BY u."createdAt" ASC`;
      const platforms = await tx.$queryRaw<PlatformHospital[]>`
        SELECT "id", "name", "slug", "timezone" FROM "Hospital" WHERE "isPlatformTenant" = true`;

      if (admins.length) {
        const existing = admins.length === 1 ? admins[0] : undefined;
        const home = existing && platforms.find((hospital) => hospital.id === existing.hospitalId);
        if (existing && home && this.config.get<string>('BOOTSTRAP_REPLACE_EXISTING') === 'true') {
          const archivedAt = new Date();
          const archivedEmail = `deleted-${existing.id}@medcore.invalid`;
          await tx.user.update({
            where: { id: existing.id, hospitalId: home.id },
            data: { email: archivedEmail, isActive: false, deletedAt: archivedAt },
          });
          await this.ensureSystemPrincipal(tx, home.id);
          await tx.$executeRaw`SELECT set_config('app.actor_user_id', ${SYSTEM_ACTOR_ID}, true)`;
          const superAdminId = randomUUID();
          await tx.user.create({ data: {
            id: superAdminId, hospitalId: home.id, email, passwordHash, role: UserRole.SUPER_ADMIN,
            firstName, lastName, emailVerifiedAt: new Date(),
          } });
          await tx.auditLog.create({ data: {
            hospitalId: home.id, actorUserId: SYSTEM_ACTOR_ID, action: 'CREATE', targetType: 'PlatformBootstrapReplacement',
            targetId: superAdminId, ipAddress: '127.0.0.1', occurredAt: new Date(),
          } });
          this.logger.warn(`Previous platform administrator ${existing.id} was deactivated and replaced`);
          return { created: true, credentialsSynced: false, platformHospitalId: home.id, superAdminId };
        }
        if (existing && home && existing.isActive && existing.emailNormalized === emailNormalized) {
          const credentialsSynced = this.config.get<string>('BOOTSTRAP_SYNC_EXISTING_CREDENTIALS') === 'true';
          await this.ensureSystemPrincipal(tx, home.id);
          await tx.$executeRaw`SELECT set_config('app.actor_user_id', ${SYSTEM_ACTOR_ID}, true)`;
          if (credentialsSynced) {
            await tx.user.update({
              where: { id: existing.id, hospitalId: home.id },
              // Login excludes soft-deleted users. Explicit credential recovery
              // must restore this existing account as well as replace its hash.
              data: { passwordHash, deletedAt: null, isActive: true },
            });
            await tx.auditLog.create({ data: {
              hospitalId: home.id, actorUserId: SYSTEM_ACTOR_ID, action: 'UPDATE',
              targetType: 'PlatformBootstrapCredentialSync', targetId: existing.id,
              ipAddress: '127.0.0.1', occurredAt: new Date(),
            } });
            this.logger.warn('Existing Super Admin credentials were synchronized from explicit bootstrap configuration');
          }
          return { created: false, credentialsSynced, platformHospitalId: home.id, superAdminId: existing.id };
        }
        throw new ConflictException('A Super Admin already exists; bootstrap cannot create another account');
      }
      if (platforms.length > 1) throw new ConflictException('More than one platform tenant exists; manual review is required');

      let platform = platforms[0];
      if (platform) {
        if (platform.slug !== hospitalSlug || platform.name !== hospitalName || platform.timezone !== timezone) {
          throw new ConflictException('The existing platform tenant does not match the bootstrap environment configuration');
        }
      } else {
        const hospitalId = randomUUID();
        platform = await tx.hospital.create({
          data: { id: hospitalId, name: hospitalName, slug: hospitalSlug, timezone, isActive: true, isPlatformTenant: true },
          select: { id: true, name: true, slug: true, timezone: true },
        });
      }

      await this.ensureSystemPrincipal(tx, platform.id);
      await tx.$executeRaw`SELECT set_config('app.actor_user_id', ${SYSTEM_ACTOR_ID}, true)`;

      const superAdminId = randomUUID();
      await tx.user.create({ data: {
        id: superAdminId, hospitalId: platform.id, email, passwordHash, role: UserRole.SUPER_ADMIN,
        firstName, lastName, emailVerifiedAt: new Date(),
      } });
      const [{ clientIp }] = await tx.$queryRaw<Array<{ clientIp: string | null }>>`
        SELECT inet_client_addr()::text AS "clientIp"
      `;
      await tx.auditLog.create({ data: {
        hospitalId: platform.id, actorUserId: SYSTEM_ACTOR_ID, action: 'CREATE', targetType: 'PlatformBootstrap',
        targetId: platform.id, ipAddress: clientIp, occurredAt: new Date(),
      } });
      this.logger.log(`Initial platform administrator provisioned for tenant ${platform.id}`);
      return { created: true, credentialsSynced: false, platformHospitalId: platform.id, superAdminId };
    });
  }

  private async ensureSystemPrincipal(tx: Prisma.TransactionClient, platformHospitalId: string): Promise<void> {
    const existing = await tx.user.findFirst({
      where: { id: SYSTEM_ACTOR_ID, hospitalId: platformHospitalId },
      select: { id: true, role: true, isActive: true },
    });
    if (existing) {
      if (existing.role !== UserRole.SYSTEM || !existing.isActive) {
        throw new ConflictException('The reserved SYSTEM actor identity is inconsistent; manual review is required');
      }
      return;
    }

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
  }

  private required(name: string): string {
    const value = this.config.get<string>(name);
    if (!value) throw new Error(`Missing required bootstrap environment setting: ${name}`);
    return value;
  }
}
