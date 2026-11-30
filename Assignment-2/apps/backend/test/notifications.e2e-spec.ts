import { INestApplication } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import { JwtService } from '@nestjs/jwt';
import { NotificationChannel, NotificationEventType, UserRole } from '@prisma/client';
import { Queue, Worker } from 'bullmq';
import { io, Socket } from 'socket.io-client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/config/configure-app';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import { RedisService } from '../src/modules/redis/redis.service';
import { NotificationsService } from '../src/modules/notifications/notifications.service';
import { NotificationDispatcher } from '../src/modules/notifications/notification-dispatcher';
import { NotificationQueueService, NotificationQueueJob } from '../src/modules/notifications/notification-queue.processor';
import { EmailProvider, SmsProvider } from '../src/modules/notifications/notification.providers';
import { NotificationGateway } from '../src/modules/notifications/notification.gateway';

jest.setTimeout(120_000);

type TestUser = { id: string; hospitalId: string; role: UserRole; email: string };
type TestHospital = { id: string; slug: string };
type Delivery = { id: string; channel: NotificationChannel };

describe('Notifications integration (PostgreSQL + Redis + Socket.IO)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let redis: RedisService;
  let jwt: JwtService;
  let notifications: NotificationsService;
  let dispatcher: NotificationDispatcher;
  let queueService: NotificationQueueService;
  let gateway: NotificationGateway;
  let emailQueue: Queue<NotificationQueueJob>;
  let smsQueue: Queue<NotificationQueueJob>;
  let inAppQueue: Queue<NotificationQueueJob>;
  let hospitalA: TestHospital;
  let hospitalB: TestHospital;
  let platformHospitalId: string;
  let patient: TestUser;
  let anotherPatient: TestUser;
  let foreignPatient: TestUser;
  let userByRole: Partial<Record<UserRole, TestUser>>;
  const appointmentByUser = new Map<string, { confirmed: string; cancelled: string; emergency: string }>();
  const tokenByUser = new Map<string, string>();
  let socketUrl = '';
  let emailBehavior: (to: string, subject: string, text: string) => Promise<{ providerMessageId?: string }>;
  let smsBehavior: (to: string, text: string) => Promise<{ providerMessageId?: string }>;
  const emailSend = jest.fn((to: string, subject: string, text: string) => emailBehavior(to, subject, text));
  const smsSend = jest.fn((to: string, text: string) => smsBehavior(to, text));

  const signToken = (user: TestUser): Promise<string> => jwt.signAsync({
    sub: user.id,
    hospitalId: user.hospitalId,
    role: user.role,
    jti: randomUUID(),
    ver: '0',
  }, { secret: process.env.JWT_ACCESS_SECRET, expiresIn: '15m' });

  async function createEvent(
    user: TestUser,
    eventType: NotificationEventType,
    channels: NotificationChannel[],
    key = `e2e:${eventType}:${randomUUID()}`,
  ): Promise<void> {
    await prisma.withWriteContext({ systemJob: true, hospitalId: user.hospitalId }, (tx) =>
      notifications.createEvent(tx, {
        hospitalId: user.hospitalId,
        recipientUserId: user.id,
        eventType,
        idempotencyKey: key,
        ...(eventType === NotificationEventType.EMERGENCY_APPOINTMENT
          ? { appointmentId: appointmentByUser.get(user.id)!.emergency }
          : eventType === NotificationEventType.APPOINTMENT_CANCELLED
            ? { appointmentId: appointmentByUser.get(user.id)!.cancelled }
            : eventType === NotificationEventType.APPOINTMENT_CONFIRMED
              ? { appointmentId: appointmentByUser.get(user.id)!.confirmed }
              : {}),
        channels,
      }),
    );
  }

  async function deliveryFor(user: TestUser, eventType: NotificationEventType, channel: NotificationChannel): Promise<Delivery> {
    const row = await prisma.notificationDelivery.findFirstOrThrow({
      where: {
        hospitalId: user.hospitalId,
        channel,
        notification: { recipientUserId: user.id, eventType },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, channel: true },
    });
    return row;
  }

  async function waitForDelivery(hospitalId: string, id: string, status: 'SENT' | 'FAILED', timeout = 40_000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const delivery = await prisma.notificationDelivery.findFirstOrThrow({
        where: { id, hospitalId },
        select: { status: true, attemptCount: true, sanitizedErrorCode: true, providerMessageId: true },
      });
      if (delivery.status === status) return delivery;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`Notification delivery ${id} did not reach ${status}`);
  }

  async function connect(token: string): Promise<Socket> {
    const socket = io(socketUrl, { auth: { token }, transports: ['websocket'], reconnection: false, timeout: 5_000 });
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('connect_error', reject);
      socket.once('disconnect', (reason) => reject(new Error(`Socket disconnected before connect: ${reason}`)));
    });
    return socket;
  }

  async function waitForRoom(room: string, userId: string): Promise<void> {
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      const members = await gateway.server.in(room).fetchSockets();
      if (members.some((member) => (member.data.actor as { sub?: string } | undefined)?.sub === userId)) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`Socket for ${userId} did not join its notification room`);
  }

  beforeAll(async () => {
    emailBehavior = async () => ({ providerMessageId: `email-${randomUUID()}` });
    smsBehavior = async () => ({ providerMessageId: `sms-${randomUUID()}` });

    const emailAdapter = { send: emailSend };
    const smsAdapter = { send: smsSend };
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(EmailProvider).useValue(emailAdapter)
      .overrideProvider(SmsProvider).useValue(smsAdapter)
      .compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    await app.listen(0, '127.0.0.1');
    const address = app.getHttpServer().address() as { port: number };
    socketUrl = `http://127.0.0.1:${address.port}/notifications`;
    prisma = app.get(PrismaService);
    redis = app.get(RedisService);
    jwt = app.get(JwtService);
    notifications = app.get(NotificationsService);
    dispatcher = app.get(NotificationDispatcher);
    queueService = app.get(NotificationQueueService);
    gateway = app.get(NotificationGateway);
    emailQueue = app.get<Queue<NotificationQueueJob>>(getQueueToken('notification-emails'));
    smsQueue = app.get<Queue<NotificationQueueJob>>(getQueueToken('notification-sms'));
    inAppQueue = app.get<Queue<NotificationQueueJob>>(getQueueToken('notification-in-app'));
    await Promise.all([
      emailQueue.drain(true),
      smsQueue.drain(true),
      inAppQueue.drain(true),
    ]);

    const suffix = randomUUID();
    const hospitals = await prisma.withWriteContext({ systemJob: true, clientIp: '127.0.0.1' }, async (tx) => {
      const a = await tx.hospital.create({ data: {
        name: `Notification E2E A ${suffix}`, slug: `notification-e2e-a-${suffix}`, timezone: 'UTC',
      }, select: { id: true, slug: true } });
      const b = await tx.hospital.create({ data: {
        name: `Notification E2E B ${suffix}`, slug: `notification-e2e-b-${suffix}`, timezone: 'UTC',
      }, select: { id: true, slug: true } });
      let platform = await tx.hospital.findFirst({
        where: { isPlatformTenant: true },
        select: { id: true },
      });
      if (!platform) {
        platform = await tx.hospital.create({
          data: { name: `Notification E2E Platform ${suffix}`, slug: `notification-platform-${suffix}`, timezone: 'UTC', isPlatformTenant: true },
          select: { id: true },
        });
      }
      return { a, b, platformId: platform.id };
    });
    hospitalA = hospitals.a;
    hospitalB = hospitals.b;
    platformHospitalId = hospitals.platformId;

    const users = await prisma.withWriteContext({ systemJob: true }, async (tx) => {
      const records: TestUser[] = [];
      for (const role of Object.values(UserRole).filter((candidate) => candidate !== UserRole.SYSTEM)) {
        const hospitalId = role === UserRole.SUPER_ADMIN ? platformHospitalId : hospitalA.id;
        const isPatient = role === UserRole.PATIENT;
        records.push(await tx.user.create({
          data: {
            hospitalId, email: `${role.toLowerCase()}-${suffix}@example.test`,
            passwordHash: 'notification-e2e-fixture-not-a-login-password', role,
            firstName: 'Notification', lastName: role, emailVerifiedAt: new Date(),
            phone: isPatient ? '+12025550123' : undefined,
            phoneVerifiedAt: isPatient ? new Date() : undefined,
          },
          select: { id: true, hospitalId: true, role: true, email: true },
        }));
      }
      const extraPatient = await tx.user.create({
        data: {
          hospitalId: hospitalA.id, email: `another-patient-${suffix}@example.test`,
          passwordHash: 'notification-e2e-fixture-not-a-login-password', role: UserRole.PATIENT,
          firstName: 'Another', lastName: 'Patient', emailVerifiedAt: new Date(),
        },
        select: { id: true, hospitalId: true, role: true, email: true },
      });
      const remotePatient = await tx.user.create({
        data: {
          hospitalId: hospitalB.id, email: `foreign-patient-${suffix}@example.test`,
          passwordHash: 'notification-e2e-fixture-not-a-login-password', role: UserRole.PATIENT,
          firstName: 'Foreign', lastName: 'Patient', emailVerifiedAt: new Date(),
          phone: '+12025550124', phoneVerifiedAt: new Date(),
        },
        select: { id: true, hospitalId: true, role: true, email: true },
      });
      return { records, extraPatient, remotePatient };
    });

    const patientUser = users.records.find((user) => user.role === UserRole.PATIENT)!;
    const doctorUser = users.records.find((user) => user.role === UserRole.DOCTOR)!;
    const sources = await prisma.withWriteContext({ systemJob: true }, async (tx) => {
      const department = await tx.department.create({
        data: { hospitalId: hospitalA.id, name: `Notification Department ${suffix}`, code: `ND-${suffix.slice(0, 8)}` },
      });
      const doctor = await tx.doctor.create({
        data: { hospitalId: hospitalA.id, userId: doctorUser.id, specialization: 'Notification E2E' },
      });
      await tx.doctorDepartment.create({ data: { hospitalId: hospitalA.id, doctorId: doctor.id, departmentId: department.id } });
      const patientProfile = await tx.patient.create({ data: { hospitalId: hospitalA.id, userId: patientUser.id } });
      const extraPatientProfile = await tx.patient.create({ data: { hospitalId: hospitalA.id, userId: users.extraPatient.id } });
      await tx.patient.create({ data: { hospitalId: hospitalB.id, userId: users.remotePatient.id } });
      const future = new Date(Date.now() + 10 * 24 * 60 * 60_000);
      const confirmed = await tx.appointment.create({
        data: {
          hospitalId: hospitalA.id, doctorId: doctor.id, patientId: patientProfile.id, departmentId: department.id,
          startAt: future, endAt: new Date(future.getTime() + 30 * 60_000), scheduledTimezone: 'UTC',
          startOffsetMinutes: 0, endOffsetMinutes: 0, status: 'CONFIRMED', createdByUserId: doctorUser.id,
        },
      });
      const cancelled = await tx.appointment.create({
        data: {
          hospitalId: hospitalA.id, doctorId: doctor.id, patientId: patientProfile.id, departmentId: department.id,
          startAt: new Date(future.getTime() + 60 * 60_000), endAt: new Date(future.getTime() + 90 * 60_000),
          scheduledTimezone: 'UTC', startOffsetMinutes: 0, endOffsetMinutes: 0, status: 'CANCELLED', createdByUserId: doctorUser.id,
        },
      });
      const emergency = await tx.appointment.create({
        data: {
          hospitalId: hospitalA.id, doctorId: doctor.id, patientId: patientProfile.id, departmentId: department.id,
          startAt: new Date(future.getTime() + 2 * 60 * 60_000), endAt: new Date(future.getTime() + 150 * 60_000),
          scheduledTimezone: 'UTC', startOffsetMinutes: 0, endOffsetMinutes: 0, status: 'PENDING',
          isEmergency: true, createdByUserId: doctorUser.id,
        },
      });
      const extraConfirmed = await tx.appointment.create({
        data: {
          hospitalId: hospitalA.id, doctorId: doctor.id, patientId: extraPatientProfile.id, departmentId: department.id,
          startAt: new Date(future.getTime() + 4 * 60 * 60_000), endAt: new Date(future.getTime() + 270 * 60_000),
          scheduledTimezone: 'UTC', startOffsetMinutes: 0, endOffsetMinutes: 0, status: 'CONFIRMED', createdByUserId: doctorUser.id,
        },
      });
      return {
        patientAppointments: { confirmed: confirmed.id, cancelled: cancelled.id, emergency: emergency.id },
        extraPatientAppointments: { confirmed: extraConfirmed.id, cancelled: cancelled.id, emergency: emergency.id },
      };
    });
    userByRole = Object.fromEntries(users.records.map((user) => [user.role, user])) as Partial<Record<UserRole, TestUser>>;
    patient = userByRole[UserRole.PATIENT]!;
    anotherPatient = users.extraPatient;
    foreignPatient = users.remotePatient;
    appointmentByUser.set(patient.id, sources.patientAppointments);
    appointmentByUser.set(anotherPatient.id, sources.extraPatientAppointments);
    const allUsers = [...users.records, anotherPatient, foreignPatient];
    for (const user of allUsers) {
      await redis.client.set(`user:token-version:${user.id}`, '0');
      tokenByUser.set(user.id, await signToken(user));
    }
  });

  afterAll(async () => {
    for (const socket of sockets) socket.disconnect();
    if (app) await app.close();
  });
  const sockets: Socket[] = [];

  it('uses PostgreSQL and Redis and persists in-app records with read/unread and preferences', async () => {
    const auth = { Authorization: `Bearer ${tokenByUser.get(patient.id)}` };
    const unreadBefore = (await request(app.getHttpServer()).get('/api/v1/notifications/me/unread-count').set(auth).expect(200))
      .body.data.unreadCount as number;
    await createEvent(patient, NotificationEventType.APPOINTMENT_CONFIRMED, [NotificationChannel.IN_APP], 'in-app-unread');
    const notification = await prisma.notification.findFirstOrThrow({
      where: { hospitalId: hospitalA.id, recipientUserId: patient.id, idempotencyKey: 'in-app-unread' },
      include: { deliveries: true },
    });
    expect(notification.deliveries).toEqual(expect.arrayContaining([
      expect.objectContaining({ channel: NotificationChannel.IN_APP }),
    ]));
    const inAppDelivery = notification.deliveries.find((row) => row.channel === NotificationChannel.IN_APP)!;
    await dispatcher.dispatchPending();
    await waitForDelivery(hospitalA.id, inAppDelivery.id, 'SENT');
    expect(await (await inAppQueue.getJob(inAppDelivery.id))?.getState()).toBe('completed');
    await request(app.getHttpServer()).get('/api/v1/notifications/me/unread-count').set(auth).expect(200)
      .expect((response) => expect(response.body.data.unreadCount).toBe(unreadBefore + 1));
    const history = await request(app.getHttpServer()).get('/api/v1/notifications/me').set(auth).expect(200);
    expect(history.body.data.items.some((row: { id: string }) => row.id === notification.id)).toBe(true);
    expect(history.body.data.items.find((row: { id: string }) => row.id === notification.id)).not.toHaveProperty('message');
    await request(app.getHttpServer()).patch(`/api/v1/notifications/${notification.id}/read`).set(auth).expect(200)
      .expect((response) => expect(response.body.data.readAt).toBeTruthy());
    await request(app.getHttpServer()).get('/api/v1/notifications/me/unread-count').set(auth).expect(200)
      .expect((response) => expect(response.body.data.unreadCount).toBe(unreadBefore));

    await request(app.getHttpServer()).put('/api/v1/notifications/preferences/SMS').set(auth)
      .send({ enabled: false }).expect(200);
    const preference = await prisma.notificationPreference.findFirstOrThrow({
      where: { hospitalId: hospitalA.id, userId: patient.id, channel: NotificationChannel.SMS },
    });
    expect(preference.enabled).toBe(false);
    expect((await request(app.getHttpServer()).get('/api/v1/notifications/preferences').set(auth).expect(200)).body.data)
      .toEqual(expect.arrayContaining([expect.objectContaining({ channel: 'SMS', enabled: false })]));

    for (const user of Object.values(userByRole)) {
      if (!user) continue;
      const result = await request(app.getHttpServer()).get('/api/v1/notifications/me')
        .set('Authorization', `Bearer ${tokenByUser.get(user.id)}`).expect(200);
      expect(Array.isArray(result.body.data.items)).toBe(true);
    }
    expect(userByRole[UserRole.SUPER_ADMIN]?.hospitalId).toBe(platformHospitalId);
  });

  it('rejects cross-user and cross-hospital notification reads and creates no cross-tenant record', async () => {
    await createEvent(patient, NotificationEventType.APPOINTMENT_CONFIRMED, [NotificationChannel.IN_APP], 'isolation-target');
    const target = await prisma.notification.findFirstOrThrow({
      where: { hospitalId: hospitalA.id, idempotencyKey: 'isolation-target' },
      select: { id: true },
    });
    await request(app.getHttpServer()).patch(`/api/v1/notifications/${target.id}/read`)
      .set('Authorization', `Bearer ${tokenByUser.get(anotherPatient.id)}`).expect(404);
    await request(app.getHttpServer()).patch(`/api/v1/notifications/${target.id}/read`)
      .set('Authorization', `Bearer ${tokenByUser.get(foreignPatient.id)}`).expect(404);

    await prisma.withWriteContext({ systemJob: true, hospitalId: hospitalA.id }, (tx) =>
      notifications.createEvent(tx, {
        hospitalId: hospitalA.id,
        recipientUserId: foreignPatient.id,
        eventType: NotificationEventType.INVOICE_GENERATED,
        idempotencyKey: 'cross-hospital-recipient',
        channels: [NotificationChannel.EMAIL],
      }),
    );
    expect(await prisma.notification.count({ where: { hospitalId: hospitalA.id, idempotencyKey: 'cross-hospital-recipient' } })).toBe(0);
    const otherTenantList = await request(app.getHttpServer()).get('/api/v1/notifications/me')
      .set('Authorization', `Bearer ${tokenByUser.get(foreignPatient.id)}`).expect(200);
    expect(otherTenantList.body.data.items.some((row: { id: string }) => row.id === target.id)).toBe(false);
  });

  it('fans email and SMS into Redis queues and records controlled provider success in PostgreSQL', async () => {
    emailSend.mockClear();
    smsSend.mockClear();
    await prisma.withWriteContext({ systemJob: true, hospitalId: hospitalA.id }, (tx) =>
      tx.notificationPreference.upsert({
        where: { hospitalId_userId_channel: { hospitalId: hospitalA.id, userId: patient.id, channel: NotificationChannel.SMS } },
        create: { hospitalId: hospitalA.id, userId: patient.id, channel: NotificationChannel.SMS, enabled: true },
        update: { enabled: true },
      }),
    );
    await createEvent(patient, NotificationEventType.APPOINTMENT_CONFIRMED, [NotificationChannel.EMAIL, NotificationChannel.SMS], 'email-sms-success');
    await dispatcher.dispatchPending();
    const [email, sms] = await Promise.all([
      deliveryFor(patient, NotificationEventType.APPOINTMENT_CONFIRMED, NotificationChannel.EMAIL),
      deliveryFor(patient, NotificationEventType.APPOINTMENT_CONFIRMED, NotificationChannel.SMS),
    ]);
    const [emailResult, smsResult] = await Promise.all([
      waitForDelivery(hospitalA.id, email.id, 'SENT'),
      waitForDelivery(hospitalA.id, sms.id, 'SENT'),
    ]);
    expect(emailSend).toHaveBeenCalledTimes(1);
    expect(smsSend).toHaveBeenCalledTimes(1);
    expect(emailSend.mock.calls[0][2]).not.toMatch(/diagnosis|clinical|medical record/i);
    expect(emailResult.providerMessageId).toMatch(/^email-/);
    expect(smsResult.providerMessageId).toMatch(/^sms-/);
    expect(await (await emailQueue.getJob(email.id))?.getState()).toBe('completed');
    expect(await (await smsQueue.getJob(sms.id))?.getState()).toBe('completed');
  });

  it('records preference-disabled and unavailable SMS recipients as failed deliveries', async () => {
    await prisma.withWriteContext({ systemJob: true, hospitalId: hospitalA.id }, (tx) =>
      tx.notificationPreference.upsert({
        where: { hospitalId_userId_channel: { hospitalId: hospitalA.id, userId: patient.id, channel: NotificationChannel.SMS } },
        create: { hospitalId: hospitalA.id, userId: patient.id, channel: NotificationChannel.SMS, enabled: false },
        update: { enabled: false },
      }),
    );
    await createEvent(patient, NotificationEventType.APPOINTMENT_CONFIRMED, [NotificationChannel.SMS], 'sms-disabled');
    const disabled = await deliveryFor(patient, NotificationEventType.APPOINTMENT_CONFIRMED, NotificationChannel.SMS);
    await dispatcher.dispatchPending();
    expect(await waitForDelivery(hospitalA.id, disabled.id, 'FAILED'))
      .toMatchObject({ sanitizedErrorCode: 'CHANNEL_DISABLED' });

    await createEvent(anotherPatient, NotificationEventType.APPOINTMENT_CONFIRMED, [NotificationChannel.SMS], 'sms-unavailable');
    const unavailable = await deliveryFor(anotherPatient, NotificationEventType.APPOINTMENT_CONFIRMED, NotificationChannel.SMS);
    await dispatcher.dispatchPending();
    expect(await waitForDelivery(hospitalA.id, unavailable.id, 'FAILED'))
      .toMatchObject({ sanitizedErrorCode: 'RECIPIENT_UNAVAILABLE' });
  });

  it('retries provider failures five times with exponential BullMQ backoff and records terminal failure', async () => {
    emailSend.mockClear();
    emailBehavior = async () => { throw new Error('controlled provider failure'); };
    await createEvent(anotherPatient, NotificationEventType.APPOINTMENT_CONFIRMED, [NotificationChannel.EMAIL], 'email-retries');
    await dispatcher.dispatchPending();
    const delivery = await deliveryFor(anotherPatient, NotificationEventType.APPOINTMENT_CONFIRMED, NotificationChannel.EMAIL);
    const failed = await waitForDelivery(hospitalA.id, delivery.id, 'FAILED', 50_000);
    const job = await emailQueue.getJob(delivery.id);
    expect(emailSend).toHaveBeenCalledTimes(5);
    expect(failed).toMatchObject({ attemptCount: 5, sanitizedErrorCode: 'PROVIDER_FAILURE' });
    expect(job?.opts.attempts).toBe(5);
    expect(job?.opts.backoff).toEqual({ type: 'exponential', delay: 1_000 });
    expect(await job?.getState()).toBe('failed');
    emailBehavior = async () => ({ providerMessageId: `email-${randomUUID()}` });
  });

  it('uses an atomic delivery claim so duplicate jobs cannot send twice and idempotency prevents duplicate records', async () => {
    const key = `idempotent:${randomUUID()}`;
    await Promise.all([1, 2].map(() => prisma.withWriteContext({ systemJob: true, hospitalId: hospitalA.id }, (tx) =>
      notifications.createEvent(tx, {
        hospitalId: hospitalA.id,
        recipientUserId: patient.id,
        eventType: NotificationEventType.APPOINTMENT_CANCELLED,
        idempotencyKey: key,
        appointmentId: appointmentByUser.get(patient.id)!.cancelled,
        channels: [NotificationChannel.EMAIL],
      }),
    )));
    expect(await prisma.notification.count({ where: { hospitalId: hospitalA.id, recipientUserId: patient.id, idempotencyKey: key } })).toBe(1);
    const notification = await prisma.notification.findFirstOrThrow({ where: { hospitalId: hospitalA.id, idempotencyKey: key } });
    const delivery = await prisma.notificationDelivery.findFirstOrThrow({ where: { hospitalId: hospitalA.id, notificationId: notification.id } });
    let release!: () => void;
    let entered!: () => void;
    const waitingProvider = new Promise<void>((resolve) => { release = resolve; });
    const providerEntered = new Promise<void>((resolve) => { entered = resolve; });
    const baseline = emailSend.mock.calls.length;
    emailBehavior = async () => {
      entered();
      await waitingProvider;
      return { providerMessageId: `email-${randomUUID()}` };
    };
    await emailQueue.add('send-notification', { hospitalId: hospitalA.id, deliveryId: delivery.id }, {
      jobId: delivery.id, attempts: 5, backoff: { type: 'exponential', delay: 1_000 },
    });
    await providerEntered;
    await emailQueue.add('duplicate-delivery', { hospitalId: hospitalA.id, deliveryId: delivery.id }, {
      jobId: `${delivery.id}-duplicate`, attempts: 5,
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(emailSend).toHaveBeenCalledTimes(baseline + 1);
    expect((await prisma.notificationDelivery.findFirstOrThrow({ where: { hospitalId: hospitalA.id, id: delivery.id } })).status).toBe('PROCESSING');
    release();
    await waitForDelivery(hospitalA.id, delivery.id, 'SENT');
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      const duplicateJob = await emailQueue.getJob(`${delivery.id}-duplicate`);
      if (await duplicateJob?.getState() === 'completed') break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(emailSend).toHaveBeenCalledTimes(baseline + 1);
    emailBehavior = async () => ({ providerMessageId: `email-${randomUUID()}` });
  });

  it('recovers missing BullMQ jobs and resumes persisted work after a worker restart', async () => {
    await createEvent(patient, NotificationEventType.APPOINTMENT_CONFIRMED, [NotificationChannel.EMAIL], 'dispatcher-recovery');
    const delivery = await deliveryFor(patient, NotificationEventType.APPOINTMENT_CONFIRMED, NotificationChannel.EMAIL);
    const removed = await emailQueue.getJob(delivery.id);
    if (removed) await removed.remove();
    await dispatcher.dispatchPending();
    const recovered = await emailQueue.getJob(delivery.id);
    expect(recovered).not.toBeNull();
    await waitForDelivery(hospitalA.id, delivery.id, 'SENT');

    const queueName = `notification-restart-${randomUUID()}`;
    const workerOneConnection = redis.client.duplicate();
    const workerOne = new Worker(queueName, (job) => queueService.deliver(job, NotificationChannel.EMAIL), {
      connection: workerOneConnection,
    });
    try {
      await workerOne.waitUntilReady();
    } finally {
      await workerOne.close();
      await workerOneConnection.quit();
    }
    await createEvent(anotherPatient, NotificationEventType.APPOINTMENT_CONFIRMED, [NotificationChannel.EMAIL], 'worker-restart');
    const restartDelivery = await deliveryFor(anotherPatient, NotificationEventType.APPOINTMENT_CONFIRMED, NotificationChannel.EMAIL);
    const restartQueueConnection = redis.client.duplicate();
    const workerTwoConnection = redis.client.duplicate();
    const restartQueue = new Queue<NotificationQueueJob>(queueName, { connection: restartQueueConnection });
    let workerTwo: Worker<NotificationQueueJob> | undefined;
    try {
      await restartQueue.add('restart-test', { hospitalId: hospitalA.id, deliveryId: restartDelivery.id }, {
        jobId: restartDelivery.id, attempts: 5,
      });
      expect(await (await restartQueue.getJob(restartDelivery.id))?.getState()).toBe('waiting');
      workerTwo = new Worker(queueName, (job) => queueService.deliver(job, NotificationChannel.EMAIL), {
        connection: workerTwoConnection,
      });
      await workerTwo.waitUntilReady();
      await waitForDelivery(hospitalA.id, restartDelivery.id, 'SENT');
    } finally {
      if (workerTwo) await workerTwo.close();
      await restartQueue.close();
      await Promise.all([workerTwoConnection.quit(), restartQueueConnection.quit()]);
    }
  });

  it('rolls back notification writes with their originating transaction', async () => {
    const key = `rollback:${randomUUID()}`;
    const appointmentId = appointmentByUser.get(patient.id)!.confirmed;
    await expect(prisma.withWriteContext({ systemJob: true, hospitalId: hospitalA.id }, async (tx) => {
      await tx.appointment.update({
        where: { hospitalId_id: { hospitalId: hospitalA.id, id: appointmentId } },
        data: { status: 'CANCELLED', statusChangedAt: new Date(), cancelledAt: new Date(), cancellationReason: 'E2E rollback' },
      });
      await notifications.createEvent(tx, {
        hospitalId: hospitalA.id,
        recipientUserId: patient.id,
        eventType: NotificationEventType.APPOINTMENT_CANCELLED,
        idempotencyKey: key,
        appointmentId,
        channels: [NotificationChannel.IN_APP],
      });
      throw new Error('rollback sentinel');
    })).rejects.toThrow('rollback sentinel');
    expect(await prisma.notification.count({ where: { hospitalId: hospitalA.id, idempotencyKey: key } })).toBe(0);
    expect(await prisma.appointment.findFirstOrThrow({
      where: { hospitalId: hospitalA.id, id: appointmentId },
      select: { status: true },
    })).toMatchObject({ status: 'CONFIRMED' });
  });

  it('authenticates Socket.IO with current JWT sessions and isolates realtime delivery by user and tenant', async () => {
    const patientSocket = await connect(tokenByUser.get(patient.id)!);
    const otherSocket = await connect(tokenByUser.get(anotherPatient.id)!);
    const foreignSocket = await connect(tokenByUser.get(foreignPatient.id)!);
    sockets.push(patientSocket, otherSocket, foreignSocket);
    const room = `tenant:${hospitalA.id}:user:${patient.id}`;
    await waitForRoom(room, patient.id);
    await waitForRoom(`tenant:${hospitalA.id}:user:${anotherPatient.id}`, anotherPatient.id);
    const members = await gateway.server.in(room).fetchSockets();
    expect(members.some((member) => (member.data.actor as { sub?: string } | undefined)?.sub === patient.id)).toBe(true);
    expect(members.some((member) => (member.data.actor as { sub?: string } | undefined)?.sub === anotherPatient.id)).toBe(false);
    const otherHospitalRoom = `tenant:${hospitalB.id}:user:${foreignPatient.id}`;
    await waitForRoom(otherHospitalRoom, foreignPatient.id);

    let delivered!: (event: { id: string; eventType: string }) => void;
    const received = new Promise<{ id: string; eventType: string }>((resolve) => { delivered = resolve; });
    patientSocket.once('notification', delivered);
    const foreignEvents: unknown[] = [];
    const otherEvents: unknown[] = [];
    foreignSocket.on('notification', (event) => foreignEvents.push(event));
    otherSocket.on('notification', (event) => otherEvents.push(event));
    await createEvent(patient, NotificationEventType.EMERGENCY_APPOINTMENT, [NotificationChannel.IN_APP], 'socket-target');
    await dispatcher.dispatchPending();
    const notification = await prisma.notification.findFirstOrThrow({ where: { hospitalId: hospitalA.id, idempotencyKey: 'socket-target' } });
    await expect(Promise.race([
      received,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('socket notification timeout')), 10_000)),
    ])).resolves.toMatchObject({ id: notification.id, eventType: NotificationEventType.EMERGENCY_APPOINTMENT });
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(otherEvents).toHaveLength(0);
    expect(foreignEvents).toHaveLength(0);

    const invalid = io(socketUrl, { auth: { token: 'invalid.jwt.token' }, transports: ['websocket'], reconnection: false, timeout: 5_000 });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Invalid JWT was not rejected')), 5_000);
      invalid.once('connect_error', () => {
        clearTimeout(timer);
        resolve();
      });
      invalid.once('connect', () => {
        clearTimeout(timer);
        reject(new Error('Invalid JWT unexpectedly connected'));
      });
    });
    expect(invalid.connected).toBe(false);
    invalid.disconnect();

    patientSocket.disconnect();
    await new Promise((resolve) => setTimeout(resolve, 100));
    const reconnected = await connect(tokenByUser.get(patient.id)!);
    sockets.push(reconnected);
    await waitForRoom(room, patient.id);
    expect((await gateway.server.in(room).fetchSockets()).some((member) => (member.data.actor as { sub?: string } | undefined)?.sub === patient.id)).toBe(true);
  });
});
