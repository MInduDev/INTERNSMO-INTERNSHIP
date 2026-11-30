import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CLINICAL_OBJECT_STORAGE, S3ClinicalObjectStorage } from '../medical-records/clinical-object-storage';
import { PrescriptionsController, MedicinesController } from './prescriptions.controller';
import { PrescriptionsService } from './prescriptions.service';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [AuthModule, NotificationsModule],
  controllers: [PrescriptionsController, MedicinesController],
  providers: [
    PrescriptionsService,
    S3ClinicalObjectStorage,
    { provide: CLINICAL_OBJECT_STORAGE, useExisting: S3ClinicalObjectStorage },
  ],
  exports: [PrescriptionsService],
})
export class PrescriptionsModule {}
