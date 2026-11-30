import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { LoggerModule } from 'nestjs-pino';
import { randomUUID } from 'node:crypto';
import { validateEnvironment } from './config/environment';
import { AuthModule } from './modules/auth/auth.module';
import { TenantContextInterceptor } from './common/tenant-context.interceptor';
import { HealthModule } from './modules/health/health.module';
import { JobsModule } from './modules/jobs/jobs.module';
import { PrismaModule } from './modules/prisma/prisma.module';
import { RedisModule } from './modules/redis/redis.module';
import { HospitalsModule } from './modules/hospitals/hospitals.module';
import { AppointmentsModule } from './modules/appointments/appointments.module';
import { MedicalRecordsModule } from './modules/medical-records/medical-records.module';
import { PrescriptionsModule } from './modules/prescriptions/prescriptions.module';
import { LaboratoryModule } from './modules/laboratory/laboratory.module';
import { PharmacyModule } from './modules/pharmacy/pharmacy.module';
import { BillingModule } from './modules/billing/billing.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { PatientsModule } from './modules/patients/patients.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { SearchModule } from './modules/search/search.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: ['../../.env', '.env'], validate: validateEnvironment }),
    LoggerModule.forRoot({
      pinoHttp: {
        level: process.env.LOG_LEVEL ?? 'info',
        redact: {
          paths: [
            'req.headers.authorization', 'req.headers.cookie', 'req.headers["x-csrf-token"]',
            'req.body.password', 'req.body.currentPassword', 'req.body.newPassword',
            'req.body.refreshToken', 'req.body.otp', 'req.body.token', 'req.body.idToken',
            'req.body.accessToken', 'req.body.email', 'req.body.phone',
            'req.body.payload', 'req.body.payloadCiphertext', 'req.body.diagnosis',
            'req.body.clinicalNotes', 'req.body.notes',
            'res.headers["set-cookie"]',
          ],
          censor: '[REDACTED]',
        },
        genReqId: (req) => {
          const supplied = req.headers['x-request-id']?.toString();
          return supplied && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(supplied) ? supplied : randomUUID();
        },
      },
    }),
    PrismaModule,
    RedisModule,
    JobsModule,
    AuthModule,
    HospitalsModule,
    AppointmentsModule,
    MedicalRecordsModule,
    PrescriptionsModule,
    LaboratoryModule,
    PharmacyModule,
    BillingModule,
    PaymentsModule,
    NotificationsModule,
    PatientsModule,
    AnalyticsModule,
    SearchModule,
    HealthModule,
  ],
  providers: [TenantContextInterceptor],
})
export class AppModule {}
