import { InjectQueue } from '@nestjs/bullmq';
import { BadRequestException, Injectable, Logger, ServiceUnavailableException, UnauthorizedException, ConflictException, NotFoundException, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { UserRole } from '@prisma/client';
import { Queue } from 'bullmq';
import bcrypt from 'bcrypt';
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual, randomUUID } from 'node:crypto';
import { CookieOptions, Response } from 'express';
import { ApiException } from '../../common/api-exception';
import { AuthenticatedActor, permissionsForRole } from '../../common/auth-types';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { AcceptInvitationDto, ChangePasswordDto, ForgotPasswordDto, GoogleAuthDto, LoginDto, PhoneOtpRequestDto, ReceptionistRegisterPatientDto, RegisterDto, ResendVerificationEmailDto, ResetPasswordDto, UpdateOwnProfileDto, VerifyEmailDto } from './auth.dto';

const ACCESS_SECONDS = 15 * 60;
const REFRESH_SECONDS = 7 * 24 * 60 * 60;
const OTP_SECONDS = 10 * 60;
const PASSWORD_RESET_SECONDS = 30 * 60;
const PATIENT_SETUP_INVITATION_SECONDS = 72 * 60 * 60;
const REFRESH_COOKIE = 'medcore_refresh';
const CSRF_COOKIE = 'medcore_csrf';
const REFRESH_PATH = '/api/v1/auth';
const PASSWORD_COMPLEXITY_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&#^()_+\-=\[\]{};':"\\|,.<>\/?]).{12,72}$/;
const ROTATE_SESSION_LUA = "if redis.call('GET', KEYS[1]) == ARGV[1] then redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3]); return 1 else return 0 end";
const REVOKE_SESSION_LUA = "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end";
const CONSUME_INVITATION_LUA = "local value = redis.call('GET', KEYS[1]); if value then redis.call('DEL', KEYS[1]); return value else return nil end";

interface TokenClaims { sub: string; hospitalId: string; role: UserRole; jti: string; did?: string; ver: string }
type AuthUser = { id: string; hospitalId: string; role: UserRole; email: string; firstName: string; lastName: string; canApproveLabReports: boolean };

function digest(value: string): string { return createHash('sha256').update(value).digest('hex'); }
function makeOtp(): string { return randomInt(0, 1_000_000).toString().padStart(6, '0'); }
function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left); const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly cookieOptions: CookieOptions;
  private readonly csrfCookieOptions: CookieOptions;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    @InjectQueue('emails') private readonly emailQueue: Queue,
  ) {
    this.cookieOptions = { httpOnly: true, secure: config.get('NODE_ENV') === 'production', sameSite: 'strict', path: REFRESH_PATH };
    this.csrfCookieOptions = { httpOnly: false, secure: config.get('NODE_ENV') === 'production', sameSite: 'strict', path: '/' };
  }

  async sendHospitalAdminInvitation(email: string, firstName: string, hospitalName: string, token: string): Promise<void> {
    this.ensureEmailConfigured();
    const webUrl = this.config.get<string>('WEB_APP_URL', 'http://localhost:3000').replace(/\/$/, '');
    const invitationUrl = `${webUrl}/accept-invitation?token=${encodeURIComponent(token)}`;
    await this.emailQueue.add('set-password', {
      to: email,
      subject: `Set up your Hospital Admin account for ${hospitalName}`,
      text: `Hello ${firstName},\n\nYour Hospital Admin account for ${hospitalName} is ready. Set your password and activate the account using this link:\n\n${invitationUrl}\n\nThe link expires in 72 hours and can be used once. If you were not expecting this invitation, please contact your MedCore platform administrator.`,
    }, { attempts: 5 });
  }

  async sendHospitalStaffInvitation(email: string, firstName: string, role: UserRole, token: string): Promise<void> {
    this.ensureEmailConfigured();
    const webUrl = this.config.get<string>('WEB_APP_URL', 'http://localhost:3000').replace(/\/$/, '');
    const invitationUrl = `${webUrl}/accept-invitation?token=${encodeURIComponent(token)}`;
    const roleName = role.toLowerCase().replaceAll('_', ' ');
    await this.emailQueue.add('set-password', {
      to: email,
      subject: `Set up your MedCore ${roleName} account`,
      text: `Hello ${firstName},\n\nYour MedCore ${roleName} account is ready. Set your password and activate your account using this link:\n\n${invitationUrl}\n\nThe link expires in 72 hours and can be used once. If you were not expecting this invitation, please contact your hospital administrator.`,
    }, { attempts: 5 });
  }

  async register(dto: RegisterDto, clientIp: string, requestId?: string): Promise<{ userId: string; verificationRequired: true }> {
    this.ensureEmailConfigured();
    if (Buffer.byteLength(dto.password, 'utf8') > 72) throw new ApiException(400, 'INVALID_PASSWORD', 'Password exceeds the supported length');
    if (!PASSWORD_COMPLEXITY_REGEX.test(dto.password)) {
      throw new ApiException(400, 'WEAK_PASSWORD', 'Password must be 12-72 characters long and contain uppercase, lowercase, digit, and special character');
    }
    const hospital = await this.prisma.hospital.findFirst({ where: { slug: dto.hospitalSlug, isActive: true, isPlatformTenant: false }, select: { id: true } });
    if (!hospital) throw new NotFoundException('Hospital not found');
    const email = dto.email.trim();
    const existing = await this.prisma.user.findFirst({ where: { hospitalId: hospital.id, emailNormalized: email.toLowerCase() }, select: { id: true } });
    if (existing) throw new ConflictException({ code: 'ACCOUNT_EXISTS', message: 'An account already exists for this hospital and email' });
    const passwordHash = await bcrypt.hash(dto.password, 12);
    const userId = randomUUID();
    const user = await this.prisma.withWriteContext({ userId, hospitalId: hospital.id, clientIp, requestId }, async (tx) => {
      const created = await tx.user.create({ data: { id: userId, hospitalId: hospital.id, email, passwordHash, role: UserRole.PATIENT, firstName: dto.firstName.trim(), lastName: dto.lastName.trim(), phone: dto.phone ?? null } });
      await tx.patient.create({ data: { hospitalId: hospital.id, userId: created.id } });
      return created;
    });
    const otp = makeOtp();
    try {
      await this.redis.client.set(`email-otp:${user.id}`, digest(otp), 'EX', OTP_SECONDS);
      await this.emailQueue.add('verify-email', { to: email, subject: 'Verify your MedCore account', text: `Your MedCore verification code is ${otp}. It expires in 10 minutes.` }, { attempts: 5 });
    } catch (error) {
      await this.redis.client.del(`email-otp:${user.id}`);
      await this.prisma.withWriteContext({ userId: user.id, hospitalId: hospital.id, clientIp, requestId }, async (tx) => {
        await tx.patient.deleteMany({ where: { hospitalId: hospital.id, userId: user.id } });
        await tx.user.deleteMany({ where: { hospitalId: hospital.id, id: user.id } });
      });
      throw error;
    }
    return { userId: user.id, verificationRequired: true };
  }

  async listRegistrationHospitals(search?: string): Promise<{ items: Array<{ name: string; slug: string }> }> {
    const term = search?.trim();
    const items = await this.prisma.hospital.findMany({
      where: {
        isActive: true,
        isPlatformTenant: false,
        ...(term ? { OR: [
          { name: { contains: term, mode: 'insensitive' as const } },
          { slug: { contains: term.toLowerCase(), mode: 'insensitive' as const } },
        ] } : {}),
      },
      select: { name: true, slug: true },
      orderBy: { name: 'asc' },
      take: 100,
    });
    return { items };
  }

  async registerPatientByReceptionist(actor: AuthenticatedActor, dto: ReceptionistRegisterPatientDto, clientIp: string, requestId?: string): Promise<{ patientId: string; name: string; verificationRequired: true }> {
    if (actor.role !== UserRole.RECEPTIONIST) throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Only Receptionists may register patients' });
    this.ensureEmailConfigured();
    const email = dto.email.trim();
    const existing = await this.prisma.user.findFirst({
      where: { hospitalId: actor.hospitalId, emailNormalized: email.toLowerCase(), deletedAt: null },
      select: { id: true },
    });
    if (existing) throw new ConflictException({ code: 'PATIENT_EMAIL_EXISTS', message: 'A patient account already exists for this hospital and email' });
    const userId = randomUUID();
    const patientId = randomUUID();
    const dummyPasswordHash = await bcrypt.hash(randomBytes(32).toString('base64url'), 12);
    try {
      await this.prisma.withWriteContext({ userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp, requestId }, async (tx) => {
        const user = await tx.user.create({
          data: {
            id: userId, hospitalId: actor.hospitalId, email, passwordHash: dummyPasswordHash, role: UserRole.PATIENT,
            firstName: dto.firstName.trim(), lastName: dto.lastName.trim(), phone: dto.phone ?? null, emailVerifiedAt: null, isActive: true,
          },
        });
        await tx.patient.create({ data: { id: patientId, hospitalId: actor.hospitalId, userId: user.id } });
        await tx.auditLog.create({ data: { hospitalId: actor.hospitalId, actorUserId: actor.userId, action: 'CREATE', targetType: 'Patient', targetId: patientId, ipAddress: clientIp, requestId, occurredAt: new Date() } });
      });
      const token = randomBytes(32).toString('base64url');
      await this.redis.client.set(`staff-invitation:${digest(token)}`, `${actor.hospitalId}:${userId}`, 'EX', PATIENT_SETUP_INVITATION_SECONDS);
      const webUrl = this.config.get<string>('WEB_APP_URL', 'http://localhost:3000').replace(/\/$/, '');
      await this.emailQueue.add('verify-email', {
        to: email,
        subject: 'Set up and verify your MedCore patient account',
        text: `Set a password and verify your MedCore patient account using this link: ${webUrl}/accept-invitation?token=${token}. The link expires in 72 hours.`,
      }, { attempts: 5 });
      const name = `${dto.firstName.trim()} ${dto.lastName.trim()}`.trim();
      return { patientId, name, verificationRequired: true };
    } catch (error) {
      await this.prisma.withWriteContext({ userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp, requestId }, async (tx) => {
        await tx.patient.deleteMany({ where: { hospitalId: actor.hospitalId, id: patientId } });
        await tx.user.deleteMany({ where: { hospitalId: actor.hospitalId, id: userId } });
      });
      throw error;
    }
  }

  async verifyEmail(dto: VerifyEmailDto, clientIp: string, requestId?: string): Promise<{ verified: true }> {
    const hospital = await this.prisma.hospital.findFirst({ where: { slug: dto.hospitalSlug, isActive: true, isPlatformTenant: false }, select: { id: true } });
    const user = hospital && await this.prisma.user.findFirst({ where: { hospitalId: hospital.id, emailNormalized: dto.email.trim().toLowerCase(), isActive: true, deletedAt: null } });
    if (!user) throw new UnauthorizedException('Invalid or expired verification code');
    const stored = await this.redis.client.get(`email-otp:${user.id}`);
    if (!stored || !safeEqual(stored, digest(dto.otp))) throw new UnauthorizedException('Invalid or expired verification code');
    await this.prisma.withWriteContext({ userId: user.id, hospitalId: user.hospitalId, clientIp, requestId }, (tx) => tx.user.update({ where: { id: user.id, hospitalId: user.hospitalId }, data: { emailVerifiedAt: new Date() } }));
    await this.redis.client.del(`email-otp:${user.id}`);
    return { verified: true };
  }

  async resendVerificationEmail(dto: ResendVerificationEmailDto): Promise<{ resent: true }> {
    this.ensureEmailConfigured();
    const hospital = await this.prisma.hospital.findFirst({ where: { slug: dto.hospitalSlug, isActive: true, isPlatformTenant: false }, select: { id: true } });
    const user = hospital && await this.prisma.user.findFirst({ where: { hospitalId: hospital.id, emailNormalized: dto.email.trim().toLowerCase(), isActive: true, deletedAt: null } });
    if (user && !user.emailVerifiedAt) {
      const otp = makeOtp();
      await this.redis.client.set(`email-otp:${user.id}`, digest(otp), 'EX', OTP_SECONDS);
      await this.emailQueue.add('verify-email', { to: user.email, subject: 'Verify your MedCore account', text: `Your MedCore verification code is ${otp}. It expires in 10 minutes.` }, { attempts: 5 });
    }
    return { resent: true };
  }

  async acceptInvitation(dto: AcceptInvitationDto, clientIp: string, requestId?: string): Promise<{ accepted: true }> {
    if (Buffer.byteLength(dto.password, 'utf8') > 72) throw new ApiException(400, 'INVALID_PASSWORD', 'Password exceeds the supported length');
    if (!PASSWORD_COMPLEXITY_REGEX.test(dto.password)) {
      throw new ApiException(400, 'WEAK_PASSWORD', 'Password must be 12-72 characters long and contain uppercase, lowercase, digit, and special character');
    }
    const key = `staff-invitation:${digest(dto.token)}`;
    const value = await this.redis.client.eval(CONSUME_INVITATION_LUA, 1, key) as string | null;
    const separator = value?.indexOf(':') ?? -1;
    const hospitalId = value && separator > 0 ? value.slice(0, separator) : '';
    const userId = value && separator > 0 ? value.slice(separator + 1) : '';
    if (!value || !hospitalId || !userId) throw new UnauthorizedException('Invitation is invalid or expired');
    try {
      const passwordHash = await bcrypt.hash(dto.password, 12);
      const pendingUser = await this.prisma.user.findFirst({
        where: { id: userId, hospitalId, isActive: true, deletedAt: null, emailVerifiedAt: null },
        select: { id: true, hospitalId: true },
      });
      if (!pendingUser) throw new UnauthorizedException('Invitation is invalid or expired');
      await this.prisma.withWriteContext({ userId: pendingUser.id, hospitalId: pendingUser.hospitalId, clientIp, requestId }, (tx) => tx.user.update({
        where: { id: pendingUser.id, hospitalId: pendingUser.hospitalId }, data: { passwordHash, emailVerifiedAt: new Date() },
      }));
      return { accepted: true };
    } catch (error) {
      if (!(error instanceof UnauthorizedException)) await this.redis.client.set(key, value, 'EX', 5 * 60, 'NX');
      throw error;
    }
  }

  async login(dto: LoginDto, response: Response): Promise<{ accessToken: string; tokenType: 'Bearer'; expiresIn: number; csrfToken: string }> {
    const hospital = await this.prisma.hospital.findFirst({ where: { slug: dto.hospitalSlug, isActive: true }, select: { id: true } });
    const normalizedEmail = dto.email.trim().toLowerCase();
    const lockoutKey = `auth:lockout:${hospital?.id ?? 'none'}:${normalizedEmail}`;
    const failedKey = `auth:failed:${hospital?.id ?? 'none'}:${normalizedEmail}`;

    const isLocked = await this.redis.client.get(lockoutKey);
    if (isLocked) {
      throw new ApiException(429, 'ACCOUNT_LOCKED', 'Account temporarily locked due to consecutive failed login attempts. Please try again after 15 minutes.');
    }

    const user = hospital && await this.prisma.user.findFirst({
      where: { hospitalId: hospital.id, emailNormalized: normalizedEmail, isActive: true, deletedAt: null, role: { not: UserRole.SYSTEM } },
    });
    const passwordMatches = user ? await bcrypt.compare(dto.password, user.passwordHash) : false;
    if (!user || !passwordMatches) {
      this.logger.warn(`Login rejected; hospitalFound=${Boolean(hospital)} userFound=${Boolean(user)} passwordMatches=${passwordMatches}`);
      if (hospital) {
        const fails = await this.redis.client.incr(failedKey);
        if (fails === 1) await this.redis.client.expire(failedKey, 15 * 60);
        if (fails >= 5) {
          await this.redis.client.set(lockoutKey, '1', 'EX', 15 * 60);
          await this.redis.client.del(failedKey);
          throw new ApiException(429, 'ACCOUNT_LOCKED', 'Account temporarily locked due to consecutive failed login attempts. Please try again after 15 minutes.');
        }
      }
      throw new UnauthorizedException('Invalid email or password');
    }
    await this.redis.client.del(failedKey);
    if (!user.emailVerifiedAt) throw new ForbiddenException({ code: 'EMAIL_NOT_VERIFIED', message: 'Verify your email before signing in' });
    const pair = await this.issueTokens(user);
    const csrfToken = this.csrfTokenForDevice(pair.deviceId);
    response.cookie(REFRESH_COOKIE, pair.refreshToken, { ...this.cookieOptions, maxAge: REFRESH_SECONDS * 1000 });
    response.cookie(CSRF_COOKIE, csrfToken, { ...this.csrfCookieOptions, maxAge: REFRESH_SECONDS * 1000 });
    return { accessToken: pair.accessToken, tokenType: 'Bearer', expiresIn: ACCESS_SECONDS, csrfToken };
  }

  async googleAuth(
    dto: GoogleAuthDto,
    response: Response,
    clientIp: string,
    requestId?: string,
  ): Promise<{ accessToken: string; tokenType: 'Bearer'; expiresIn: number; csrfToken: string }> {
    const clientId = this.config.get<string>('GOOGLE_CLIENT_ID');
    if (!clientId) throw new ServiceUnavailableException({ code: 'GOOGLE_AUTH_UNAVAILABLE', message: 'Google sign-in requires GOOGLE_CLIENT_ID configuration' });
    if (dto.idToken.length > 8192) throw new UnauthorizedException('Google identity token is invalid');

    let claims: { aud?: string; azp?: string; iss?: string; exp?: string; sub?: string; email?: string; email_verified?: string | boolean; given_name?: string; family_name?: string };
    try {
      const result = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(dto.idToken)}`, { signal: AbortSignal.timeout(5_000) });
      if (!result.ok) throw new Error('Provider rejected token');
      claims = await result.json() as typeof claims;
    } catch {
      throw new UnauthorizedException('Google identity token could not be verified');
    }
    const expiresAt = Number(claims.exp);
    if (claims.aud !== clientId || claims.azp && claims.azp !== clientId || !['accounts.google.com', 'https://accounts.google.com'].includes(claims.iss ?? '')
      || !Number.isSafeInteger(expiresAt) || expiresAt <= Math.floor(Date.now() / 1000) || !claims.sub
      || claims.email_verified !== true && claims.email_verified !== 'true' || !claims.email) {
      throw new UnauthorizedException('Google identity token is invalid or its email is not verified');
    }

    const hospital = await this.prisma.hospital.findFirst({ where: { slug: dto.hospitalSlug, isActive: true, isPlatformTenant: false }, select: { id: true } });
    if (!hospital) throw new NotFoundException('Hospital not found');
    const email = claims.email.trim().toLowerCase();
    const linkedUser = await this.prisma.user.findFirst({
      where: { hospitalId: hospital.id, googleSubject: claims.sub, isActive: true, deletedAt: null },
      select: { id: true, hospitalId: true, role: true, email: true, emailNormalized: true, googleSubject: true, firstName: true, lastName: true, canApproveLabReports: true, emailVerifiedAt: true },
    });
    if (linkedUser && linkedUser.emailNormalized !== email) throw new ConflictException({ code: 'GOOGLE_IDENTITY_EMAIL_CHANGED', message: 'The linked Google account email changed; contact the hospital to update account linking' });
    let user = linkedUser ?? await this.prisma.user.findFirst({
      where: { hospitalId: hospital.id, emailNormalized: email, isActive: true, deletedAt: null },
      select: { id: true, hospitalId: true, role: true, email: true, emailNormalized: true, googleSubject: true, firstName: true, lastName: true, canApproveLabReports: true, emailVerifiedAt: true },
    });
    if (!user) throw new NotFoundException({ code: 'PATIENT_ACCOUNT_REQUIRED', message: 'Register with this hospital before using Google sign-in' });
    if (user && user.role !== UserRole.PATIENT) throw new ForbiddenException({ code: 'GOOGLE_PATIENT_ACCOUNT_REQUIRED', message: 'Google sign-in is available only for patient accounts' });
    if (user && user.googleSubject && user.googleSubject !== claims.sub) throw new ConflictException({ code: 'GOOGLE_ACCOUNT_ALREADY_LINKED', message: 'This patient account is linked to a different Google identity' });
    if (user.emailNormalized !== email) throw new ConflictException({ code: 'GOOGLE_IDENTITY_EMAIL_CHANGED', message: 'The linked Google account email changed; contact the hospital to update account linking' });
    if (user.role !== UserRole.PATIENT) throw new ForbiddenException({ code: 'GOOGLE_PATIENT_ACCOUNT_REQUIRED', message: 'Google sign-in is available only for patient accounts' });
    if (user.googleSubject && user.googleSubject !== claims.sub) throw new ConflictException({ code: 'GOOGLE_ACCOUNT_ALREADY_LINKED', message: 'This patient account is linked to a different Google identity' });
    if (!user.googleSubject || !user.emailVerifiedAt) {
      const existingUserId = user.id;
      user = await this.prisma.withWriteContext({ userId: existingUserId, hospitalId: hospital.id, clientIp, requestId }, async (tx) => {
        if (!user!.googleSubject) {
          const linked = await tx.user.updateMany({
            where: { id: existingUserId, hospitalId: hospital.id, googleSubject: null },
            data: { googleSubject: claims.sub, emailVerifiedAt: user!.emailVerifiedAt ?? new Date() },
          });
          if (linked.count !== 1) throw new ConflictException({ code: 'GOOGLE_ACCOUNT_ALREADY_LINKED', message: 'This patient account was linked to another Google identity' });
          await tx.auditLog.create({ data: { hospitalId: hospital.id, actorUserId: existingUserId, action: 'UPDATE', targetType: 'User', targetId: existingUserId, ipAddress: clientIp, requestId, occurredAt: new Date() } });
        } else if (!user!.emailVerifiedAt) {
          await tx.user.updateMany({ where: { id: existingUserId, hospitalId: hospital.id, googleSubject: claims.sub }, data: { emailVerifiedAt: new Date() } });
          await tx.auditLog.create({ data: { hospitalId: hospital.id, actorUserId: existingUserId, action: 'UPDATE', targetType: 'User', targetId: existingUserId, ipAddress: clientIp, requestId, occurredAt: new Date() } });
        }
        return tx.user.findFirstOrThrow({
          where: { id: existingUserId, hospitalId: hospital.id, googleSubject: claims.sub },
          select: { id: true, hospitalId: true, role: true, email: true, emailNormalized: true, googleSubject: true, firstName: true, lastName: true, canApproveLabReports: true, emailVerifiedAt: true },
        });
      });
    }
    const pair = await this.issueTokens(user);
    const csrfToken = this.csrfTokenForDevice(pair.deviceId);
    response.cookie(REFRESH_COOKIE, pair.refreshToken, { ...this.cookieOptions, maxAge: REFRESH_SECONDS * 1000 });
    response.cookie(CSRF_COOKIE, csrfToken, { ...this.csrfCookieOptions, maxAge: REFRESH_SECONDS * 1000 });
    return { accessToken: pair.accessToken, tokenType: 'Bearer', expiresIn: ACCESS_SECONDS, csrfToken };
  }

  async refresh(
    refreshToken: string | undefined,
    csrfToken: string | undefined,
    csrfCookie: string | undefined,
    response: Response,
  ): Promise<{ accessToken: string; tokenType: 'Bearer'; expiresIn: number; csrfToken: string }> {
    if (!refreshToken) throw new UnauthorizedException('Refresh token is required');
    let claims: TokenClaims;
    try { claims = await this.jwt.verifyAsync<TokenClaims>(refreshToken, { secret: this.config.getOrThrow('JWT_REFRESH_SECRET') }); }
    catch { throw new UnauthorizedException('Refresh token is invalid or expired'); }
    if (!claims.did || !claims.sub || !claims.hospitalId || !claims.jti || !claims.ver) throw new UnauthorizedException('Refresh token is invalid');
    const expectedCsrfToken = this.csrfTokenForDevice(claims.did);
    if (!csrfToken || !csrfCookie) throw new ForbiddenException({ code: 'CSRF_TOKEN_MISSING', message: 'A CSRF token is required to refresh the session' });
    if (!safeEqual(csrfToken, expectedCsrfToken) || !safeEqual(csrfCookie, expectedCsrfToken)) {
      throw new ForbiddenException({ code: 'CSRF_TOKEN_INVALID', message: 'The CSRF token is invalid' });
    }
    const key = `rt:${claims.sub}:${claims.did}`;
    const [stored, version, user] = await Promise.all([
      this.redis.client.get(key),
      this.redis.client.get(`user:token-version:${claims.sub}`),
      this.getActiveUser(claims.sub, claims.hospitalId),
    ]);
    if (!stored) {
      // Possible token reuse attack: if a validly signed token is presented but no session is stored for this device,
      // revoke all sessions for this user to mitigate compromise.
      await this.revokeAllRefreshSessions(claims.sub);
      await this.redis.client.incr(`user:token-version:${claims.sub}`);
      throw new UnauthorizedException('Refresh token is invalid or has already been used');
    }
    if (!safeEqual(stored, digest(refreshToken)) || (version ?? '0') !== claims.ver || !user || !user.emailVerifiedAt || user.role !== claims.role) {
      // Token mismatch against current active token for this device - revoke all sessions for this user
      await this.revokeAllRefreshSessions(claims.sub);
      await this.redis.client.incr(`user:token-version:${claims.sub}`);
      throw new UnauthorizedException('Refresh token reuse detected or invalid; all sessions revoked');
    }
    const pair = await this.issueTokens(user, claims.did, claims.ver, false);
    const rotated = await this.redis.client.eval(ROTATE_SESSION_LUA, 1, key, stored, digest(pair.refreshToken), REFRESH_SECONDS);
    if (Number(rotated) !== 1) throw new UnauthorizedException('Refresh token has already been used');
    response.cookie(REFRESH_COOKIE, pair.refreshToken, { ...this.cookieOptions, maxAge: REFRESH_SECONDS * 1000 });
    response.cookie(CSRF_COOKIE, expectedCsrfToken, { ...this.csrfCookieOptions, maxAge: REFRESH_SECONDS * 1000 });
    return { accessToken: pair.accessToken, tokenType: 'Bearer', expiresIn: ACCESS_SECONDS, csrfToken: expectedCsrfToken };
  }

  async logout(actor: AuthenticatedActor, accessExpiresAt: number, refreshToken: string | undefined, response: Response): Promise<{ loggedOut: true }> {
    const ttl = Math.max(1, accessExpiresAt - Math.floor(Date.now() / 1000));
    const operations: Array<[string, string, number]> = [['at:revoked:' + actor.tokenId, '1', ttl]];
    if (refreshToken) {
      try {
        const claims = await this.jwt.verifyAsync<TokenClaims>(refreshToken, { secret: this.config.getOrThrow('JWT_REFRESH_SECRET') });
        if (claims.sub === actor.userId && claims.hospitalId === actor.hospitalId && claims.did) {
          await this.redis.client.eval(REVOKE_SESSION_LUA, 1, `rt:${actor.userId}:${claims.did}`, digest(refreshToken));
        }
      } catch { /* A stale refresh cookie is cleared while the access token session is revoked. */ }
    }
    await this.redis.client.set(operations[0][0], operations[0][1], 'EX', operations[0][2]);
    response.clearCookie(REFRESH_COOKIE, this.cookieOptions);
    response.clearCookie(CSRF_COOKIE, this.csrfCookieOptions);
    return { loggedOut: true };
  }

  async profile(actor: AuthenticatedActor): Promise<Record<string, unknown>> {
    const user = await this.prisma.user.findFirst({
      where: { id: actor.userId, hospitalId: actor.hospitalId, isActive: true, deletedAt: null },
      select: { id: true, hospitalId: true, role: true, email: true, firstName: true, lastName: true, phone: true, phoneVerifiedAt: true, canApproveLabReports: true },
    });
    if (!user) throw new UnauthorizedException('The authenticated account is no longer active');
    const { phoneVerifiedAt, ...profile } = user;
    return { ...profile, phoneVerified: Boolean(phoneVerifiedAt), permissions: permissionsForRole(user.role) };
  }

  async updateOwnProfile(actor: AuthenticatedActor, dto: UpdateOwnProfileDto, clientIp: string, requestId?: string): Promise<Record<string, unknown>> {
    const data: { firstName?: string; lastName?: string; phone?: string | null; phoneVerifiedAt?: null } = {};
    if (dto.firstName !== undefined) {
      if (typeof dto.firstName !== 'string') throw new BadRequestException({ code: 'INVALID_FIRST_NAME', message: 'First name must be text' });
      data.firstName = dto.firstName.trim();
      if (!data.firstName) throw new BadRequestException({ code: 'INVALID_FIRST_NAME', message: 'First name cannot be blank' });
    }
    if (dto.lastName !== undefined) {
      if (typeof dto.lastName !== 'string') throw new BadRequestException({ code: 'INVALID_LAST_NAME', message: 'Last name must be text' });
      data.lastName = dto.lastName.trim();
      if (!data.lastName) throw new BadRequestException({ code: 'INVALID_LAST_NAME', message: 'Last name cannot be blank' });
    }
    if (dto.phone !== undefined) {
      const phone = typeof dto.phone === 'string' ? dto.phone.trim() || null : null;
      const current = await this.prisma.user.findFirst({
        where: { id: actor.userId, hospitalId: actor.hospitalId, isActive: true, deletedAt: null },
        select: { phone: true },
      });
      if (!current) throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'User was not found' });
      if (current.phone !== phone) {
        data.phone = phone;
        data.phoneVerifiedAt = null;
      }
    }
    if (Object.keys(data).length === 0) throw new BadRequestException({ code: 'PROFILE_UPDATE_EMPTY', message: 'Provide at least one profile value to update' });

    return this.prisma.withWriteContext({ userId: actor.userId, actorHospitalId: actor.hospitalId, hospitalId: actor.hospitalId, role: actor.role, clientIp, requestId }, async (tx) => {
      const activeUser = await tx.user.findFirst({ where: { id: actor.userId, hospitalId: actor.hospitalId, isActive: true, deletedAt: null }, select: { id: true } });
      if (!activeUser) throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'User was not found' });
      const user = await tx.user.update({
        where: { id: actor.userId, hospitalId: actor.hospitalId },
        data,
        select: { id: true, hospitalId: true, role: true, email: true, firstName: true, lastName: true, phone: true, phoneVerifiedAt: true, canApproveLabReports: true },
      });
      await tx.auditLog.create({ data: { hospitalId: actor.hospitalId, actorUserId: actor.userId, action: 'UPDATE', targetType: 'User', targetId: actor.userId, ipAddress: clientIp, requestId, occurredAt: new Date() } });
      const { phoneVerifiedAt, ...profile } = user;
      return { ...profile, phoneVerified: Boolean(phoneVerifiedAt), permissions: permissionsForRole(user.role) };
    });
  }

  async getUserById(actor: AuthenticatedActor, id: string): Promise<Record<string, unknown>> {
    const isSelf = actor.userId === id;
    if (!isSelf && actor.role !== UserRole.HOSPITAL_ADMIN) {
      throw new ForbiddenException({ code: 'USER_ACCESS_DENIED', message: 'Users may only view their own profile unless they are a Hospital Admin' });
    }
    const user = await this.prisma.user.findFirst({
      where: { id, hospitalId: actor.hospitalId, deletedAt: null },
      select: { id: true, hospitalId: true, email: true, role: true, firstName: true, lastName: true, isActive: true, canApproveLabReports: true },
    });
    if (!user) throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'User was not found' });
    if (!isSelf && user.role === UserRole.PATIENT) {
      throw new ForbiddenException({ code: 'USER_ACCESS_DENIED', message: 'Hospital Admin user lookup is limited to staff profiles' });
    }
    return user;
  }

  async forgotPassword(dto: ForgotPasswordDto): Promise<{ accepted: true }> {
    this.ensureEmailConfigured();
    const hospital = await this.prisma.hospital.findFirst({ where: { slug: dto.hospitalSlug, isActive: true }, select: { id: true } });
    const user = hospital && await this.prisma.user.findFirst({ where: { hospitalId: hospital.id, emailNormalized: dto.email.trim().toLowerCase(), isActive: true, deletedAt: null }, select: { id: true, email: true } });
    if (user) {
      const token = randomBytes(32).toString('base64url');
      await this.redis.client.set(`password-reset:${digest(token)}`, `${hospital!.id}:${user.id}`, 'EX', PASSWORD_RESET_SECONDS);
      const webUrl = this.config.get<string>('WEB_APP_URL', 'http://localhost:3000').replace(/\/$/, '');
      await this.emailQueue.add('reset-password', { to: user.email, subject: 'Reset your MedCore password', text: `Reset your password using this link: ${webUrl}/reset-password?token=${token}. It expires in 30 minutes.` }, { attempts: 5 });
    }
    return { accepted: true };
  }

  async resetPassword(dto: ResetPasswordDto, clientIp: string, requestId?: string): Promise<{ reset: true }> {
    if (Buffer.byteLength(dto.newPassword, 'utf8') > 72) throw new ApiException(400, 'INVALID_PASSWORD', 'Password exceeds the supported length');
    if (!PASSWORD_COMPLEXITY_REGEX.test(dto.newPassword)) {
      throw new ApiException(400, 'WEAK_PASSWORD', 'Password must be 12-72 characters long and contain uppercase, lowercase, digit, and special character');
    }
    const key = `password-reset:${digest(dto.token)}`;
    const value = await this.redis.client.get(key);
    const separator = value?.indexOf(':') ?? -1;
    const hospitalId = value && separator > 0 ? value.slice(0, separator) : '';
    const userId = value && separator > 0 ? value.slice(separator + 1) : '';
    if (!userId || !hospitalId) throw new UnauthorizedException('Reset token is invalid or expired');
    const user = await this.prisma.user.findFirst({ where: { id: userId, hospitalId, isActive: true, deletedAt: null }, select: { id: true, hospitalId: true } });
    if (!user) throw new UnauthorizedException('Reset token is invalid or expired');
    const passwordHash = await bcrypt.hash(dto.newPassword, 12);
    await this.prisma.withWriteContext({ userId: user.id, hospitalId: user.hospitalId, clientIp, requestId }, (tx) => tx.user.update({ where: { id: user.id, hospitalId: user.hospitalId }, data: { passwordHash } }));
    await this.redis.client.del(key);
    const nextVersion = await this.redis.client.incr(`user:token-version:${user.id}`);
    await this.revokeAllRefreshSessions(user.id);
    this.logger.log(`Password reset completed; token version ${nextVersion}`);
    return { reset: true };
  }

  async changePassword(actor: AuthenticatedActor, dto: ChangePasswordDto, clientIp: string, requestId?: string): Promise<{ changed: true }> {
    if (Buffer.byteLength(dto.newPassword, 'utf8') > 72) throw new ApiException(400, 'INVALID_PASSWORD', 'Password exceeds the supported length');
    if (!PASSWORD_COMPLEXITY_REGEX.test(dto.newPassword)) {
      throw new ApiException(400, 'WEAK_PASSWORD', 'Password must be 12-72 characters long and contain uppercase, lowercase, digit, and special character');
    }
    const user = await this.prisma.user.findFirst({
      where: { id: actor.userId, hospitalId: actor.hospitalId, isActive: true, deletedAt: null },
    });
    if (!user || !(await bcrypt.compare(dto.currentPassword, user.passwordHash))) {
      throw new UnauthorizedException('Current password is incorrect');
    }
    const passwordHash = await bcrypt.hash(dto.newPassword, 12);
    await this.prisma.withWriteContext({ userId: user.id, hospitalId: user.hospitalId, clientIp, requestId }, (tx) =>
      tx.user.update({ where: { id: user.id, hospitalId: user.hospitalId }, data: { passwordHash } })
    );
    const nextVersion = await this.redis.client.incr(`user:token-version:${user.id}`);
    await this.revokeAllRefreshSessions(user.id);
    this.logger.log(`Password changed for user ${user.id}; token version ${nextVersion}`);
    return { changed: true };
  }

  async requestPhoneOtp(actor: AuthenticatedActor, dto: PhoneOtpRequestDto): Promise<{ accepted: true }> {
    if (this.config.get<string>('TEST_PROVIDER_MODE') === 'true') {
      const otp = '123456';
      await this.redis.client.set(`phone-otp:${actor.userId}`, `${dto.phone}:${digest(otp)}`, 'EX', OTP_SECONDS);
      return { accepted: true };
    }
    const sid = this.config.get<string>('TWILIO_ACCOUNT_SID');
    const token = this.config.get<string>('TWILIO_AUTH_TOKEN');
    const from = this.config.get<string>('TWILIO_FROM_NUMBER');
    if (!sid || !token || !from) throw new ServiceUnavailableException({ code: 'SMS_PROVIDER_UNAVAILABLE', message: 'Phone verification is not configured' });
    const otp = makeOtp();
    const form = new URLSearchParams({ To: dto.phone, From: from, Body: `Your MedCore verification code is ${otp}. It expires in 10 minutes.` });
    const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST', headers: { authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded' }, body: form, signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new ServiceUnavailableException({ code: 'SMS_DELIVERY_FAILED', message: 'Phone verification could not be sent' });
    await this.redis.client.set(`phone-otp:${actor.userId}`, `${dto.phone}:${digest(otp)}`, 'EX', OTP_SECONDS);
    return { accepted: true };
  }

  async verifyPhone(actor: AuthenticatedActor, otp: string): Promise<{ verified: true }> {
    const key = `phone-otp:${actor.userId}`;
    const stored = await this.redis.client.get(key);
    const split = stored?.indexOf(':') ?? -1;
    const phone = stored && split >= 0 ? stored.slice(0, split) : '';
    const expected = stored && split >= 0 ? stored.slice(split + 1) : '';
    if (!expected || !safeEqual(expected, digest(otp))) throw new UnauthorizedException('Invalid or expired verification code');
    await this.prisma.user.update({ where: { id: actor.userId, hospitalId: actor.hospitalId }, data: { phone, phoneVerifiedAt: new Date() } });
    await this.redis.client.del(key);
    return { verified: true };
  }

  private ensureEmailConfigured(): void {
    if (this.config.get<string>('TEST_PROVIDER_MODE') === 'true') return;
    if (!this.config.get<string>('SMTP_HOST') || !this.config.get<string>('SMTP_FROM_EMAIL')) throw new ServiceUnavailableException({ code: 'EMAIL_PROVIDER_UNAVAILABLE', message: 'SMTP email delivery is not configured' });
  }

  private csrfTokenForDevice(deviceId: string): string {
    return createHmac('sha256', this.config.getOrThrow<string>('JWT_REFRESH_SECRET'))
      .update(`medcore-refresh-csrf:${deviceId}`)
      .digest('base64url');
  }

  private async issueTokens(user: AuthUser, deviceId: string = randomUUID(), version?: string, persistRefresh = true): Promise<{ accessToken: string; refreshToken: string; deviceId: string }> {
    const tokenVersion = version ?? await this.redis.client.get(`user:token-version:${user.id}`) ?? '0';
    const accessJti = randomUUID();
    const refreshJti = randomUUID();
    const accessClaims: TokenClaims = { sub: user.id, hospitalId: user.hospitalId, role: user.role, jti: accessJti, did: deviceId, ver: tokenVersion };
    const refreshClaims: TokenClaims = { ...accessClaims, jti: refreshJti };
    const [accessToken, refreshToken] = await Promise.all([
      this.jwt.signAsync(accessClaims, { secret: this.config.getOrThrow('JWT_ACCESS_SECRET'), expiresIn: ACCESS_SECONDS }),
      this.jwt.signAsync(refreshClaims, { secret: this.config.getOrThrow('JWT_REFRESH_SECRET'), expiresIn: REFRESH_SECONDS }),
    ]);
    if (persistRefresh) await this.redis.client.set(`rt:${user.id}:${deviceId}`, digest(refreshToken), 'EX', REFRESH_SECONDS);
    return { accessToken, refreshToken, deviceId };
  }

  private getActiveUser(id: string, hospitalId: string): Promise<(AuthUser & { emailVerifiedAt: Date | null }) | null> {
    return this.prisma.user.findFirst({ where: { id, hospitalId, isActive: true, deletedAt: null }, select: { id: true, hospitalId: true, role: true, email: true, firstName: true, lastName: true, canApproveLabReports: true, emailVerifiedAt: true } });
  }

  private async revokeAllRefreshSessions(userId: string): Promise<void> {
    let cursor = '0';
    do {
      const [next, keys] = await this.redis.client.scan(cursor, 'MATCH', `rt:${userId}:*`, 'COUNT', 100);
      cursor = next;
      if (keys.length) await this.redis.client.del(...keys);
    } while (cursor !== '0');
  }
}
