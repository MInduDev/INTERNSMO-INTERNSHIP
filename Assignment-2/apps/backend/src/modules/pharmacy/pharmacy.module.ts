import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { JobsModule } from '../jobs/jobs.module';
import { PharmacyController } from './pharmacy.controller';
import { PharmacyService } from './pharmacy.service';
import { PharmacyExpiryProcessor, PharmacyExpiryScheduler } from './pharmacy-expiry.service';

@Module({
  imports: [AuthModule, JobsModule],
  controllers: [PharmacyController],
  providers: [PharmacyService, PharmacyExpiryScheduler, PharmacyExpiryProcessor],
  exports: [PharmacyService],
})
export class PharmacyModule {}
