import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DoctorsController, HospitalsController } from './hospitals.controller';
import { HospitalsService } from './hospitals.service';
import { PlatformBootstrapService } from './platform-bootstrap.service';

@Module({ imports: [AuthModule], controllers: [HospitalsController, DoctorsController], providers: [HospitalsService, PlatformBootstrapService], exports: [PlatformBootstrapService] })
export class HospitalsModule {}
