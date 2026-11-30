import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AppointmentStatus, UserRole } from '@prisma/client';
import { Request } from 'express';
import { AuthenticatedActor } from '../../common/auth-types';
import { CurrentActor } from '../../common/current-actor.decorator';
import { Roles } from '../../common/roles.decorator';
import { RolesGuard } from '../../common/authorization.guards';
import { AppointmentListQueryDto, AppointmentStatusDto, AvailabilityExceptionDto, AvailabilityQueryDto, BookAppointmentDto, CreateAvailabilityDto, FollowUpListQueryDto, RescheduleAppointmentDto, SetFollowUpDto, UpdateAvailabilityDto } from './appointments.dto';
import { AppointmentsService } from './appointments.service';

const APPOINTMENT_DISCOVERY_ROLES = [UserRole.PATIENT, UserRole.RECEPTIONIST];
const APPOINTMENT_READ_ROLES = [UserRole.DOCTOR, UserRole.RECEPTIONIST, UserRole.PATIENT];

@ApiTags('appointments')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'), RolesGuard)
@Controller({ path: 'appointments', version: '1' })
export class AppointmentsController {
  constructor(private readonly appointments: AppointmentsService) {}

  @Get('availability')
  @Roles(...APPOINTMENT_DISCOVERY_ROLES)
  @ApiOperation({ summary: 'Discover unbooked doctor slots in hospital local time' })
  availability(@CurrentActor() actor: AuthenticatedActor, @Query() query: AvailabilityQueryDto, @Req() req: Request) {
    return this.appointments.discoverAvailability(actor, query, req.ip ?? '', String(req.id));
  }

  @Post()
  @Roles(UserRole.PATIENT, UserRole.RECEPTIONIST)
  @ApiOperation({ summary: 'Book a doctor slot; creates a PENDING appointment' })
  book(@CurrentActor() actor: AuthenticatedActor, @Body() dto: BookAppointmentDto, @Req() req: Request) {
    return this.appointments.book(actor, dto, req.ip ?? '', String(req.id));
  }

  @Get()
  @Roles(...APPOINTMENT_READ_ROLES)
  @ApiOperation({ summary: 'List tenant appointments visible to the authenticated role' })
  list(@CurrentActor() actor: AuthenticatedActor, @Query() query: AppointmentListQueryDto, @Req() req: Request) {
    return this.appointments.list(actor, query, req.ip ?? '', String(req.id));
  }

  @Get('dashboard-summary')
  @Roles(UserRole.PATIENT)
  @ApiOperation({ summary: 'Read full appointment status totals for the authenticated Patient only' })
  patientDashboardSummary(@CurrentActor() actor: AuthenticatedActor, @Req() req: Request) {
    return this.appointments.patientDashboardSummary(actor, req.ip ?? '', String(req.id));
  }

  @Get('today')
  @Roles(UserRole.DOCTOR, UserRole.RECEPTIONIST)
  @ApiOperation({ summary: 'List current hospital-local day appointments scoped to the authenticated Doctor or Receptionist' })
  today(@CurrentActor() actor: AuthenticatedActor, @Req() req: Request) {
    return this.appointments.listToday(actor, req.ip ?? '', String(req.id));
  }

  @Get('follow-ups')
  @Roles(UserRole.DOCTOR)
  @ApiOperation({ summary: 'List all appointments with follow-up dates for the authenticated Doctor' })
  listFollowUps(@CurrentActor() actor: AuthenticatedActor, @Query() query: FollowUpListQueryDto, @Req() req: Request) {
    return this.appointments.listFollowUps(actor, query, req.ip ?? '', String(req.id));
  }

  @Patch(':id/follow-up/complete')
  @Roles(UserRole.DOCTOR)
  @ApiOperation({ summary: 'Mark a recommended follow-up as completed' })
  completeFollowUp(@CurrentActor() actor: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.appointments.completeFollowUp(actor, id, req.ip ?? '', String(req.id));
  }

  @Get(':id/history')
  @Roles(...APPOINTMENT_READ_ROLES)
  @ApiOperation({ summary: 'Read appointment audit and reschedule history' })
  history(@CurrentActor() actor: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Query('hospitalId') hospitalId: string | undefined, @Req() req: Request) {
    return this.appointments.history(actor, id, hospitalId, req.ip ?? '', String(req.id));
  }

  @Patch(':id/reschedule')
  @Roles(UserRole.RECEPTIONIST)
  @ApiOperation({ summary: 'Reschedule a pending or confirmed appointment' })
  reschedule(@CurrentActor() actor: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Query('hospitalId') hospitalId: string | undefined, @Body() dto: RescheduleAppointmentDto, @Req() req: Request) {
    return this.appointments.reschedule(actor, id, hospitalId, dto, req.ip ?? '', String(req.id));
  }

  @Get(':id')
  @Roles(...APPOINTMENT_READ_ROLES)
  @ApiOperation({ summary: 'Read an appointment after patient or assigned-doctor ownership checks' })
  get(@CurrentActor() actor: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Query('hospitalId') hospitalId: string | undefined, @Req() req: Request) {
    return this.appointments.get(actor, id, hospitalId, req.ip ?? '', String(req.id));
  }

  @Patch(':id/status')
  @Roles(UserRole.DOCTOR, UserRole.RECEPTIONIST)
  @ApiOperation({ summary: 'Apply an approved appointment lifecycle transition' })
  setStatus(@CurrentActor() actor: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Query('hospitalId') hospitalId: string | undefined, @Body() dto: AppointmentStatusDto, @Req() req: Request) {
    return this.appointments.changeStatus(actor, id, hospitalId, dto.status as AppointmentStatus, dto.cancellationReason, req.ip ?? '', String(req.id));
  }

  @Patch(':id/follow-up')
  @Roles(UserRole.DOCTOR)
  @ApiOperation({ summary: 'Set or update a recommended follow-up date on a completed or in-progress appointment' })
  setFollowUp(@CurrentActor() actor: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SetFollowUpDto, @Req() req: Request) {
    return this.appointments.setFollowUp(actor, id, dto, req.ip ?? '', String(req.id));
  }

  @Patch(':id/follow-up/clear')
  @Roles(UserRole.DOCTOR)
  @ApiOperation({ summary: 'Clear a follow-up recommendation from an appointment' })
  clearFollowUp(@CurrentActor() actor: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.appointments.clearFollowUp(actor, id, req.ip ?? '', String(req.id));
  }
}

@ApiTags('doctor availability')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'), RolesGuard)
@Controller({ path: 'doctor/availability', version: '1' })
export class DoctorAvailabilityController {
  constructor(private readonly appointments: AppointmentsService) {}

  @Get('mine')
  @Roles(UserRole.DOCTOR)
  @ApiOperation({ summary: 'List the authenticated Doctor weekly schedule and date exceptions' })
  mine(@CurrentActor() actor: AuthenticatedActor) {
    return this.appointments.listMyAvailability(actor);
  }

  @Post()
  @Roles(UserRole.DOCTOR)
  @ApiOperation({ summary: 'Create a weekly availability schedule for the authenticated Doctor' })
  create(@CurrentActor() actor: AuthenticatedActor, @Body() dto: CreateAvailabilityDto, @Req() req: Request) {
    return this.appointments.createAvailability(actor, dto, req.ip ?? '', String(req.id));
  }

  @Patch(':availabilityId')
  @Roles(UserRole.DOCTOR)
  @ApiOperation({ summary: 'Update the authenticated Doctor own weekly availability schedule' })
  update(@CurrentActor() actor: AuthenticatedActor, @Param('availabilityId', ParseUUIDPipe) id: string, @Body() dto: UpdateAvailabilityDto, @Req() req: Request) {
    return this.appointments.updateAvailability(actor, id, dto, req.ip ?? '', String(req.id));
  }

  @Patch(':availabilityId/deactivate')
  @Roles(UserRole.DOCTOR)
  @ApiOperation({ summary: 'Deactivate the authenticated Doctor own weekly schedule' })
  deactivate(@CurrentActor() actor: AuthenticatedActor, @Param('availabilityId', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.appointments.deactivateAvailability(actor, id, req.ip ?? '', String(req.id));
  }

  @Post(':availabilityId/exceptions')
  @Roles(UserRole.DOCTOR)
  @ApiOperation({ summary: 'Add a date exception to the Doctor own schedule' })
  exception(@CurrentActor() actor: AuthenticatedActor, @Param('availabilityId', ParseUUIDPipe) id: string, @Body() dto: AvailabilityExceptionDto, @Req() req: Request) {
    return this.appointments.addAvailabilityException(actor, id, dto, req.ip ?? '', String(req.id));
  }
}
