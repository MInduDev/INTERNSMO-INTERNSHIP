import { Module } from '@nestjs/common';
import { JobsModule } from '../jobs/jobs.module';
import { AuthModule } from '../auth/auth.module';
import { MedicalRecordsModule } from '../medical-records/medical-records.module';
import { TenantAccessService } from '../../common/tenant-access.service';
import { AppointmentReminderOutboxDispatcher } from './appointment-reminder-outbox.dispatcher';
import { AppointmentReminderDeliveryService, AppointmentReminderEmailProcessor, AppointmentReminderSmsProcessor } from './appointment-reminder.processor';
import { AppointmentsController, DoctorAvailabilityController } from './appointments.controller';
import { AppointmentsService } from './appointments.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { EmailModule } from '../email/email.module';

@Module({
  imports: [AuthModule, JobsModule, MedicalRecordsModule, NotificationsModule, EmailModule],
  controllers: [AppointmentsController, DoctorAvailabilityController],
  providers: [AppointmentsService, TenantAccessService, AppointmentReminderOutboxDispatcher, AppointmentReminderDeliveryService, AppointmentReminderEmailProcessor, AppointmentReminderSmsProcessor],
  exports: [AppointmentsService],
})
export class AppointmentsModule {}
