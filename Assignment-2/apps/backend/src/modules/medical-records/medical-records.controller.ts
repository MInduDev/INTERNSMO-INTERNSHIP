import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AuthGuard } from '@nestjs/passport';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { Request, Response } from 'express';
import { AuthenticatedActor } from '../../common/auth-types';
import { CurrentActor } from '../../common/current-actor.decorator';
import { Roles } from '../../common/roles.decorator';
import { RolesGuard } from '../../common/authorization.guards';
import { MAX_CLINICAL_FILE_BYTES } from './clinical-file.validation';
import { AmendClinicalEntryDto, AppendClinicalEntryDto, MedicalRecordListQueryDto, StartEncounterDto } from './medical-records.dto';
import { MedicalRecordsService } from './medical-records.service';

@ApiTags('medical records')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'), RolesGuard)
@Controller({ path: 'medical-records', version: '1' })
export class MedicalRecordsController {
  constructor(private readonly records: MedicalRecordsService) {}

  @Post()
  @Roles(UserRole.DOCTOR)
  @ApiOperation({ summary: 'Start a confirmed appointment encounter and create its unique medical record' })
  start(@CurrentActor() actor: AuthenticatedActor, @Body() dto: StartEncounterDto, @Req() req: Request) {
    return this.records.startEncounter(actor, dto.appointmentId, req.ip ?? '', String(req.id));
  }

  @Get('appointment/:appointmentId')
  @Roles(UserRole.DOCTOR, UserRole.NURSE, UserRole.PATIENT)
  @ApiOperation({ summary: 'Retrieve medical record for an appointment' })
  byAppointment(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('appointmentId', ParseUUIDPipe) appointmentId: string,
    @Req() req: Request,
  ) {
    return this.records.getRecordByAppointmentId(actor, appointmentId, req.ip ?? '', String(req.id));
  }

  @Get('patient/mine')
  @Roles(UserRole.PATIENT)
  @ApiOperation({ summary: 'List medical records for the authenticated patient' })
  myRecords(
    @CurrentActor() actor: AuthenticatedActor,
    @Query() query: MedicalRecordListQueryDto,
    @Req() req: Request,
  ) {
    return this.records.listMyPatientRecords(actor, query.page, query.pageSize, req.ip ?? '', String(req.id));
  }

  @Get(':patientId')
  @Roles(UserRole.DOCTOR, UserRole.NURSE, UserRole.PATIENT)
  @ApiOperation({ summary: 'List patient medical records within authorized clinical and tenant scope' })
  list(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Query() query: MedicalRecordListQueryDto,
    @Req() req: Request,
  ) {
    return this.records.listPatientRecords(actor, patientId, query.page, query.pageSize, req.ip ?? '', String(req.id));
  }

  @Post(':recordId/entries')
  @Roles(UserRole.DOCTOR, UserRole.NURSE)
  @ApiOperation({ summary: 'Append a clinical entry or assigned-Nurse vitals to an in-progress encounter' })
  append(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('recordId', ParseUUIDPipe) recordId: string,
    @Body() dto: AppendClinicalEntryDto,
    @Req() req: Request,
  ) {
    return this.records.appendEntry(actor, recordId, dto, req.ip ?? '', String(req.id));
  }

  @Post(':recordId/entries/:entryId/amendments')
  @Roles(UserRole.DOCTOR, UserRole.NURSE)
  @ApiOperation({ summary: 'Append an auditable correction without changing the original clinical entry' })
  amend(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('recordId', ParseUUIDPipe) recordId: string,
    @Param('entryId', ParseUUIDPipe) entryId: string,
    @Body() dto: AmendClinicalEntryDto,
    @Req() req: Request,
  ) {
    return this.records.amendEntry(actor, recordId, entryId, dto, req.ip ?? '', String(req.id));
  }

  @Post(':recordId/attachments')
  @Roles(UserRole.DOCTOR)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_CLINICAL_FILE_BYTES, files: 1 } }))
  @ApiOperation({ summary: 'Upload a private scanned document or image (maximum 20 MB)' })
  upload(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('recordId', ParseUUIDPipe) recordId: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Req() req: Request,
  ) {
    return this.records.uploadAttachment(actor, recordId, file, req.ip ?? '', String(req.id));
  }

  @Get(':recordId/attachments/:attachmentId')
  @Roles(UserRole.DOCTOR, UserRole.NURSE, UserRole.PATIENT)
  @ApiOperation({ summary: 'Stream a private attachment after patient, doctor, and hospital authorization' })
  async download(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('recordId', ParseUUIDPipe) recordId: string,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
    @Req() req: Request,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.records.downloadAttachment(actor, recordId, attachmentId, req.ip ?? '', String(req.id));
    response.setHeader('Content-Type', result.attachment.mimeType);
    response.setHeader('Content-Length', result.attachment.byteSize);
    response.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(result.attachment.originalFileName)}`);
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    result.stream.once('error', (error: Error) => response.destroy(error));
    result.stream.pipe(response);
  }
}
