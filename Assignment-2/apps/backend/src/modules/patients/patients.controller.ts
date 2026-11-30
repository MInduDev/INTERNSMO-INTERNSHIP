import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { AuthenticatedActor } from '../../common/auth-types';
import { RolesGuard } from '../../common/authorization.guards';
import { CurrentActor } from '../../common/current-actor.decorator';
import { Roles } from '../../common/roles.decorator';
import { PatientsService } from './patients.service';

@ApiTags('patients')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'), RolesGuard)
@Controller({ path: 'patients', version: '1' })
export class PatientsController {
  constructor(private readonly patients: PatientsService) {}

  @Get('me')
  @Roles(UserRole.PATIENT)
  @ApiOperation({ summary: 'Read the canonical Patient profile linked to the authenticated actor' })
  me(@CurrentActor() actor: AuthenticatedActor) {
    return this.patients.me(actor);
  }

  @Get('search')
  @Roles(UserRole.RECEPTIONIST)
  @ApiOperation({ summary: 'Exact Patient ID or exact email lookup for Receptionists' })
  search(@CurrentActor() actor: AuthenticatedActor, @Query('patientId') patientId?: string, @Query('email') email?: string) {
    return this.patients.search(actor, patientId, email);
  }

  @Get('clinical/:patientId')
  @Roles(UserRole.DOCTOR)
  @ApiOperation({ summary: 'Read a patient profile for a Doctor with a same-hospital appointment relationship' })
  clinicalProfile(@CurrentActor() actor: AuthenticatedActor, @Param('patientId', ParseUUIDPipe) patientId: string) {
    return this.patients.clinicalProfile(actor, patientId);
  }
}
