import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MedicalRecordsController } from './medical-records.controller';
import { ConfigService } from '@nestjs/config';
import { CLINICAL_OBJECT_STORAGE, InMemoryClinicalObjectStorage, S3ClinicalObjectStorage } from './clinical-object-storage';
import { MedicalRecordsService } from './medical-records.service';

@Module({
  imports: [AuthModule],
  controllers: [MedicalRecordsController],
  providers: [
    MedicalRecordsService,
    S3ClinicalObjectStorage,
    InMemoryClinicalObjectStorage,
    {
      provide: CLINICAL_OBJECT_STORAGE,
      useFactory: (config: ConfigService, s3: S3ClinicalObjectStorage, memory: InMemoryClinicalObjectStorage) =>
        config.get('TEST_STORAGE_MODE') === 'memory' ? memory : s3,
      inject: [ConfigService, S3ClinicalObjectStorage, InMemoryClinicalObjectStorage],
    },
  ],
  exports: [MedicalRecordsService],
})
export class MedicalRecordsModule {}
