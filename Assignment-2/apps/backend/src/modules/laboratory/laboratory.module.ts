import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { JobsModule } from '../jobs/jobs.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { CLINICAL_OBJECT_STORAGE, S3ClinicalObjectStorage } from '../medical-records/clinical-object-storage';
import { LaboratoryController, LabTestController, LaboratoryReportController } from './laboratory.controller';
import { LaboratoryNotificationDispatcher } from './laboratory-notification.dispatcher';
import { LaboratoryNotificationDeliveryService, LaboratoryNotificationEmailProcessor, LaboratoryNotificationSmsProcessor } from './laboratory-notification.processor';
import { LaboratoryService } from './laboratory.service';

@Module({
  imports: [AuthModule, JobsModule, NotificationsModule],
  controllers: [LaboratoryController, LabTestController, LaboratoryReportController],
  providers: [
    LaboratoryService,
    LaboratoryNotificationDispatcher,
    LaboratoryNotificationDeliveryService,
    LaboratoryNotificationEmailProcessor,
    LaboratoryNotificationSmsProcessor,
    S3ClinicalObjectStorage,
    { provide: CLINICAL_OBJECT_STORAGE, useExisting: S3ClinicalObjectStorage },
  ],
  exports: [LaboratoryService],
})
export class LaboratoryModule {}
