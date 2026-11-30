import { Body, Controller, Delete, ForbiddenException, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { Request } from 'express';
import { CurrentActor } from '../../common/current-actor.decorator';
import { AuthenticatedActor } from '../../common/auth-types';
import { Roles } from '../../common/roles.decorator';
import { RolesGuard } from '../../common/authorization.guards';
import { AssignBedDto, CreateBedDto, CreateDepartmentDto, CreateNurseAssignmentDto, CreateRoomDto, DoctorDirectoryQueryDto, EndNurseAssignmentDto, ListPaginationQueryDto, OnboardHospitalDto, ProvisionStaffDto, ReassignNurseAssignmentDto, UpdateAccountStatusDto, UpdateDepartmentDto, UpdateDoctorDto, UpdateHospitalStatusDto, UpdateHospitalSubscriptionDto, UpdateStaffDto } from './hospital.dto';
import { HospitalsService } from './hospitals.service';

@ApiTags('hospitals')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'), RolesGuard)
@Controller({ path: 'hospitals', version: '1' })
export class HospitalsController {
  constructor(private readonly hospitals: HospitalsService) {}

  @Get()
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'List customer hospitals; the internal platform tenant is never included' })
  list(@CurrentActor() actor: AuthenticatedActor, @Query() query: ListPaginationQueryDto) {
    return this.hospitals.listCustomerHospitals(actor, { page: query.page, pageSize: query.pageSize });
  }

  @Get('platform-summary')
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'Read audited platform-wide counts for the Super Admin dashboard' })
  platformSummary(@CurrentActor() actor: AuthenticatedActor, @Req() request: Request) {
    return this.hospitals.getPlatformSummary(actor, request.ip ?? '', String(request.id));
  }

  @Get('me/context')
  @Roles(UserRole.HOSPITAL_ADMIN, UserRole.DOCTOR, UserRole.RECEPTIONIST, UserRole.PATIENT)
  @ApiOperation({ summary: 'Read the authenticated hospital name and scheduling timezone' })
  context(@CurrentActor() actor: AuthenticatedActor) {
    return this.hospitals.getMyHospitalContext(actor);
  }

  @Post()
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'Create and verify a customer hospital with its initial Hospital Admin invitation' })
  onboard(@CurrentActor() actor: AuthenticatedActor, @Body() dto: OnboardHospitalDto, @Req() request: Request) {
    return this.hospitals.onboardHospital(actor, dto, request.ip ?? '', String(request.id));
  }

  @Post(':hospitalId/admin-invitation')
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'Issue a setup invitation for a pending initial Hospital Admin' })
  reissueAdminInvitation(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('hospitalId', ParseUUIDPipe) hospitalId: string,
    @Req() request: Request,
  ) {
    return this.hospitals.reissueHospitalAdminInvitation(actor, hospitalId, request.ip ?? '', String(request.id));
  }

  @Patch(':hospitalId/status')
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'Activate or deactivate a customer hospital' })
  updateStatus(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('hospitalId', ParseUUIDPipe) hospitalId: string,
    @Body() dto: UpdateHospitalStatusDto,
    @Req() request: Request,
  ) {
    return this.hospitals.updateHospitalStatus(actor, hospitalId, dto.isActive, request.ip ?? '', String(request.id));
  }

  @Get(':hospitalId/subscription')
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'Get current subscription details for a hospital' })
  getSubscription(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('hospitalId', ParseUUIDPipe) hospitalId: string,
  ) {
    return this.hospitals.getHospitalSubscription(actor, hospitalId);
  }

  @Patch(':hospitalId/subscription')
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'Update subscription plan and status for a hospital' })
  updateSubscription(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('hospitalId', ParseUUIDPipe) hospitalId: string,
    @Body() dto: UpdateHospitalSubscriptionDto,
    @Req() request: Request,
  ) {
    return this.hospitals.updateHospitalSubscription(actor, hospitalId, dto, request.ip ?? '', String(request.id));
  }

  @Post(':hospitalId/staff')
  @Roles(UserRole.HOSPITAL_ADMIN)
  @ApiOperation({ summary: 'Provision an invited staff account in the Hospital Admin’s own hospital' })
  provisionStaff(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('hospitalId', ParseUUIDPipe) hospitalId: string,
    @Body() dto: ProvisionStaffDto,
    @Req() request: Request,
  ) {
    return this.hospitals.provisionStaff(actor, hospitalId, dto, request.ip ?? '', String(request.id));
  }

  @Patch('me/staff/:userId')
  @Roles(UserRole.HOSPITAL_ADMIN)
  updateStaff(@CurrentActor() actor: AuthenticatedActor, @Param('userId', ParseUUIDPipe) userId: string, @Body() dto: UpdateStaffDto, @Req() request: Request) {
    return this.hospitals.updateStaff(actor, userId, dto, request.ip ?? '', String(request.id));
  }

  @Patch('me/staff/:userId/status')
  @Roles(UserRole.HOSPITAL_ADMIN)
  setStaffStatus(@CurrentActor() actor: AuthenticatedActor, @Param('userId', ParseUUIDPipe) userId: string, @Body() dto: UpdateAccountStatusDto, @Req() request: Request) {
    return this.hospitals.setStaffStatus(actor, userId, dto.isActive, request.ip ?? '', String(request.id));
  }

  @Delete('me/staff/:userId')
  @Roles(UserRole.HOSPITAL_ADMIN)
  deleteStaff(@CurrentActor() actor: AuthenticatedActor, @Param('userId', ParseUUIDPipe) userId: string, @Req() request: Request) {
    return this.hospitals.deleteStaff(actor, userId, request.ip ?? '', String(request.id));
  }

  @Get('me/departments')
  @Roles(UserRole.HOSPITAL_ADMIN, UserRole.DOCTOR, UserRole.RECEPTIONIST, UserRole.PATIENT)
  @ApiOperation({ summary: 'List active departments; Hospital Admin may request inactive departments for management' })
  departments(@CurrentActor() actor: AuthenticatedActor, @Query() query: ListPaginationQueryDto) {
    return this.hospitals.listDepartments(actor, { page: query.page, pageSize: query.pageSize, search: query.search, includeInactive: query.includeInactive === 'true' });
  }

  @Get('me/departments/:departmentId')
  @Roles(UserRole.HOSPITAL_ADMIN)
  @ApiOperation({ summary: 'Read one department in the authenticated hospital for editing' })
  department(@CurrentActor() actor: AuthenticatedActor, @Param('departmentId', ParseUUIDPipe) departmentId: string) {
    return this.hospitals.getDepartment(actor, departmentId);
  }

  @Get(':hospitalId/departments')
  @Roles(UserRole.HOSPITAL_ADMIN, UserRole.DOCTOR, UserRole.RECEPTIONIST, UserRole.PATIENT)
  @ApiOperation({ summary: 'List active departments for the authenticated hospital; cross-hospital IDs are rejected' })
  departmentsByHospital(@CurrentActor() actor: AuthenticatedActor, @Param('hospitalId', ParseUUIDPipe) hospitalId: string, @Query() query: ListPaginationQueryDto) {
    if (hospitalId !== actor.hospitalId) throw new ForbiddenException({ code: 'HOSPITAL_SCOPE_MISMATCH', message: 'Department listings are limited to the authenticated hospital' });
    return this.hospitals.listDepartments(actor, { page: query.page, pageSize: query.pageSize, search: query.search });
  }

  @Post('me/departments')
  @Roles(UserRole.HOSPITAL_ADMIN)
  createDepartment(@CurrentActor() actor: AuthenticatedActor, @Body() dto: CreateDepartmentDto, @Req() request: Request) {
    return this.hospitals.createDepartment(actor, dto, request.ip ?? '', String(request.id));
  }

  @Patch('me/departments/:departmentId')
  @Roles(UserRole.HOSPITAL_ADMIN)
  updateDepartment(@CurrentActor() actor: AuthenticatedActor, @Param('departmentId', ParseUUIDPipe) departmentId: string, @Body() dto: UpdateDepartmentDto, @Req() request: Request) {
    return this.hospitals.updateDepartment(actor, departmentId, dto, request.ip ?? '', String(request.id));
  }

  @Get('me/doctors')
  @Roles(UserRole.HOSPITAL_ADMIN, UserRole.DOCTOR, UserRole.RECEPTIONIST, UserRole.PATIENT)
  @ApiOperation({ summary: 'List active doctors in the authenticated hospital' })
  doctors(@CurrentActor() actor: AuthenticatedActor) {
    return this.hospitals.listDoctors(actor);
  }

  @Patch('me/doctors/:doctorId')
  @Roles(UserRole.HOSPITAL_ADMIN)
  updateDoctor(@CurrentActor() actor: AuthenticatedActor, @Param('doctorId', ParseUUIDPipe) doctorId: string, @Body() dto: UpdateDoctorDto, @Req() request: Request) {
    return this.hospitals.updateDoctor(actor, doctorId, dto, request.ip ?? '', String(request.id));
  }

  @Patch('me/doctors/:doctorId/status')
  @Roles(UserRole.HOSPITAL_ADMIN)
  setDoctorStatus(@CurrentActor() actor: AuthenticatedActor, @Param('doctorId', ParseUUIDPipe) doctorId: string, @Body() dto: UpdateAccountStatusDto, @Req() request: Request) {
    return this.hospitals.setDoctorStatus(actor, doctorId, dto.isActive, request.ip ?? '', String(request.id));
  }

  @Delete('me/doctors/:doctorId')
  @Roles(UserRole.HOSPITAL_ADMIN)
  deleteDoctor(@CurrentActor() actor: AuthenticatedActor, @Param('doctorId', ParseUUIDPipe) doctorId: string, @Req() request: Request) {
    return this.hospitals.deleteDoctor(actor, doctorId, request.ip ?? '', String(request.id));
  }

  @Get('me/staff')
  @Roles(UserRole.HOSPITAL_ADMIN)
  staff(@CurrentActor() actor: AuthenticatedActor) {
    return this.hospitals.listStaff(actor);
  }

  @Get('me/nurses')
  @Roles(UserRole.HOSPITAL_ADMIN)
  nurses(@CurrentActor() actor: AuthenticatedActor) {
    return this.hospitals.listNurses(actor);
  }

  @Get('me/nurse-patient-assignments')
  @Roles(UserRole.HOSPITAL_ADMIN)
  nurseAssignments(@CurrentActor() actor: AuthenticatedActor) {
    return this.hospitals.listNurseAssignments(actor);
  }

  @Post('me/nurse-patient-assignments')
  @Roles(UserRole.HOSPITAL_ADMIN)
  createNurseAssignment(@CurrentActor() actor: AuthenticatedActor, @Body() dto: CreateNurseAssignmentDto, @Req() request: Request) {
    return this.hospitals.createNurseAssignment(actor, dto, request.ip ?? '', String(request.id));
  }

  @Post('me/nurse-patient-assignments/:assignmentId/reassign')
  @Roles(UserRole.HOSPITAL_ADMIN)
  reassignNurseAssignment(@CurrentActor() actor: AuthenticatedActor, @Param('assignmentId', ParseUUIDPipe) assignmentId: string, @Body() dto: ReassignNurseAssignmentDto, @Req() request: Request) {
    return this.hospitals.reassignNurseAssignment(actor, assignmentId, dto, request.ip ?? '', String(request.id));
  }

  @Post('me/nurse-patient-assignments/:assignmentId/end')
  @Roles(UserRole.HOSPITAL_ADMIN)
  endNurseAssignment(@CurrentActor() actor: AuthenticatedActor, @Param('assignmentId', ParseUUIDPipe) assignmentId: string, @Body() dto: EndNurseAssignmentDto, @Req() request: Request) {
    return this.hospitals.endNurseAssignment(actor, assignmentId, dto, request.ip ?? '', String(request.id));
  }

  @Get('me/nurse-assigned-patients')
  @Roles(UserRole.NURSE)
  nurseAssignedPatients(@CurrentActor() actor: AuthenticatedActor) {
    return this.hospitals.listNurseAssignedPatients(actor);
  }

  @Get('me/nurse-assigned-patients/:patientId/location')
  @Roles(UserRole.NURSE)
  nursePatientLocation(@CurrentActor() actor: AuthenticatedActor, @Param('patientId', ParseUUIDPipe) patientId: string) {
    return this.hospitals.getNursePatientLocation(actor, patientId);
  }

  @Get('me/rooms')
  @Roles(UserRole.HOSPITAL_ADMIN)
  rooms(@CurrentActor() actor: AuthenticatedActor, @Query() query: ListPaginationQueryDto) {
    return this.hospitals.listRooms(actor, { page: query.page, pageSize: query.pageSize });
  }

  @Post('me/rooms')
  @Roles(UserRole.HOSPITAL_ADMIN)
  createRoom(@CurrentActor() actor: AuthenticatedActor, @Body() dto: CreateRoomDto, @Req() request: Request) {
    return this.hospitals.createRoom(actor, dto, request.ip ?? '', String(request.id));
  }

  @Get('me/beds')
  @Roles(UserRole.HOSPITAL_ADMIN)
  beds(@CurrentActor() actor: AuthenticatedActor) {
    return this.hospitals.listBeds(actor);
  }

  @Post('me/beds')
  @Roles(UserRole.HOSPITAL_ADMIN)
  createBed(@CurrentActor() actor: AuthenticatedActor, @Body() dto: CreateBedDto, @Req() request: Request) {
    return this.hospitals.createBed(actor, dto, request.ip ?? '', String(request.id));
  }

  @Post('me/beds/:bedId/assignments')
  @Roles(UserRole.HOSPITAL_ADMIN)
  assignBed(@CurrentActor() actor: AuthenticatedActor, @Param('bedId', ParseUUIDPipe) bedId: string, @Body() dto: AssignBedDto, @Req() request: Request) {
    return this.hospitals.assignBed(actor, bedId, dto, request.ip ?? '', String(request.id));
  }

  @Post('me/beds/:bedId/assignments/:assignmentId/release')
  @Roles(UserRole.HOSPITAL_ADMIN)
  releaseBed(@CurrentActor() actor: AuthenticatedActor, @Param('bedId', ParseUUIDPipe) bedId: string, @Param('assignmentId', ParseUUIDPipe) assignmentId: string, @Req() request: Request) {
    return this.hospitals.releaseBed(actor, bedId, assignmentId, request.ip ?? '', String(request.id));
  }
}

@ApiTags('doctors')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'), RolesGuard)
@Controller({ path: 'doctors', version: '1' })
export class DoctorsController {
  constructor(private readonly hospitals: HospitalsService) {}

  @Get()
  @ApiOperation({ summary: 'List same-hospital doctors with optional specialisation filter and pagination' })
  list(@CurrentActor() actor: AuthenticatedActor, @Query() query: DoctorDirectoryQueryDto) {
    return this.hospitals.listDoctorsByDirectory(actor, query);
  }
}
