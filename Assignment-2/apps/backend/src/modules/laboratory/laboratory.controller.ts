import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { UserRole } from '@prisma/client';
import { AuthenticatedActor } from '../../common/auth-types';
import { CurrentActor } from '../../common/current-actor.decorator';
import { Roles } from '../../common/roles.decorator';
import { RolesGuard } from '../../common/authorization.guards';
import { CreateLabOrderDto, CreateLabResultDto, CreateLabTestDto, CollectLabSampleDto, LabOrderListQueryDto, PatchLabOrderResultDto, ReviewLabResultDto } from './laboratory.dto';
import { LaboratoryService } from './laboratory.service';

@ApiTags('laboratory')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'), RolesGuard)
@Controller({ path: 'lab-orders', version: '1' })
export class LaboratoryController {
  constructor(private readonly laboratory: LaboratoryService) {}

  @Post()
  @Roles(UserRole.DOCTOR)
  @ApiOperation({ summary: 'Create a hospital-scoped laboratory order for an authorized encounter' })
  create(@CurrentActor() actor: AuthenticatedActor, @Body() dto: CreateLabOrderDto, @Req() req: Request) {
    return this.laboratory.createOrder(actor, dto, req.ip ?? '', String(req.id));
  }

  @Get()
  @Roles(UserRole.DOCTOR, UserRole.LAB_TECHNICIAN, UserRole.PATIENT, UserRole.RECEPTIONIST)
  @ApiOperation({ summary: 'List laboratory orders visible within the authenticated patient, doctor, receptionist intake, or lab scope' })
  list(@CurrentActor() actor: AuthenticatedActor, @Query() query: LabOrderListQueryDto, @Req() req: Request) {
    return this.laboratory.list(actor, query, req.ip ?? '', String(req.id));
  }

  @Get('dashboard-summary')
  @Roles(UserRole.LAB_TECHNICIAN)
  dashboardSummary(@CurrentActor() actor: AuthenticatedActor) {
    return this.laboratory.dashboardSummary(actor);
  }

  @Get(':id')
  @Roles(UserRole.DOCTOR, UserRole.LAB_TECHNICIAN, UserRole.PATIENT)
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentActor() actor: AuthenticatedActor, @Req() req: Request) {
    return this.laboratory.get(actor, id, req.ip ?? '', String(req.id));
  }

  @Patch(':id/collect')
  @Roles(UserRole.RECEPTIONIST, UserRole.LAB_TECHNICIAN)
  collect(@Param('id', ParseUUIDPipe) id: string, @CurrentActor() actor: AuthenticatedActor, @Body() dto: CollectLabSampleDto, @Req() req: Request) {
    return this.laboratory.collect(actor, id, dto, req.ip ?? '', String(req.id));
  }

  @Patch(':id/tests/:testId/process')
  @Roles(UserRole.LAB_TECHNICIAN)
  process(@Param('id', ParseUUIDPipe) id: string, @Param('testId', ParseUUIDPipe) testId: string, @CurrentActor() actor: AuthenticatedActor, @Req() req: Request) {
    return this.laboratory.startProcessing(actor, id, testId, req.ip ?? '', String(req.id));
  }

  @Post(':id/tests/:testId/results')
  @Roles(UserRole.LAB_TECHNICIAN)
  enterResult(@Param('id', ParseUUIDPipe) id: string, @Param('testId', ParseUUIDPipe) testId: string, @CurrentActor() actor: AuthenticatedActor, @Body() dto: CreateLabResultDto, @Req() req: Request) {
    return this.laboratory.enterResult(actor, id, testId, dto, req.ip ?? '', String(req.id));
  }

  @Patch(':id/result')
  @Roles(UserRole.LAB_TECHNICIAN)
  @ApiOperation({ summary: 'Enter a laboratory result for an order test with immutable result history' })
  patchResult(@Param('id', ParseUUIDPipe) id: string, @CurrentActor() actor: AuthenticatedActor, @Body() dto: PatchLabOrderResultDto, @Req() req: Request) {
    const { testId, ...result } = dto;
    return this.laboratory.enterResult(actor, id, testId, result, req.ip ?? '', String(req.id));
  }

  @Post(':id/tests/:testId/results/latest/submit')
  @Roles(UserRole.LAB_TECHNICIAN)
  submitResult(@Param('id', ParseUUIDPipe) id: string, @Param('testId', ParseUUIDPipe) testId: string, @CurrentActor() actor: AuthenticatedActor, @Req() req: Request) {
    return this.laboratory.submitLatest(actor, id, testId, req.ip ?? '', String(req.id));
  }

  @Patch(':id/tests/:testId/results/latest/review')
  @Roles(UserRole.LAB_TECHNICIAN)
  review(@Param('id', ParseUUIDPipe) id: string, @Param('testId', ParseUUIDPipe) testId: string, @CurrentActor() actor: AuthenticatedActor, @Body() dto: ReviewLabResultDto, @Req() req: Request) {
    return this.laboratory.reviewLatest(actor, id, testId, dto, req.ip ?? '', String(req.id));
  }

  @Get(':id/history')
  @Roles(UserRole.DOCTOR, UserRole.LAB_TECHNICIAN, UserRole.PATIENT)
  history(@Param('id', ParseUUIDPipe) id: string, @CurrentActor() actor: AuthenticatedActor, @Req() req: Request) {
    return this.laboratory.history(actor, id, req.ip ?? '', String(req.id));
  }

  @Patch(':id/cancel')
  @Roles(UserRole.DOCTOR)
  cancel(@Param('id', ParseUUIDPipe) id: string, @CurrentActor() actor: AuthenticatedActor, @Req() req: Request) {
    return this.laboratory.cancel(actor, id, req.ip ?? '', String(req.id));
  }
}

@ApiTags('laboratory catalogue')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'), RolesGuard)
@Controller({ path: 'lab-tests', version: '1' })
export class LabTestController {
  constructor(private readonly laboratory: LaboratoryService) {}

  @Get()
  @Roles(UserRole.DOCTOR, UserRole.LAB_TECHNICIAN, UserRole.HOSPITAL_ADMIN)
  @ApiOperation({ summary: 'Search the active laboratory test catalogue for the authenticated hospital' })
  list(@CurrentActor() actor: AuthenticatedActor, @Query('search') search: string | undefined) {
    return this.laboratory.listTests(actor, search);
  }

  @Post()
  @Roles(UserRole.LAB_TECHNICIAN, UserRole.HOSPITAL_ADMIN)
  create(@CurrentActor() actor: AuthenticatedActor, @Body() dto: CreateLabTestDto, @Req() req: Request) {
    return this.laboratory.createTest(actor, dto, req.ip ?? '', String(req.id));
  }
}

@ApiTags('laboratory reports')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'), RolesGuard)
@Controller({ path: 'lab-results', version: '1' })
export class LaboratoryReportController {
  constructor(private readonly laboratory: LaboratoryService) {}

  @Post(':resultId/attachments')
  @Roles(UserRole.LAB_TECHNICIAN)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 20 * 1024 * 1024, files: 1 } }))
  upload(@Param('resultId', ParseUUIDPipe) resultId: string, @CurrentActor() actor: AuthenticatedActor, @UploadedFile() file: Express.Multer.File | undefined, @Req() req: Request) {
    return this.laboratory.uploadReport(actor, resultId, file, req.ip ?? '', String(req.id));
  }

  @Get(':resultId/report')
  @Roles(UserRole.DOCTOR, UserRole.PATIENT)
  async download(@Param('resultId', ParseUUIDPipe) resultId: string, @CurrentActor() actor: AuthenticatedActor, @Req() req: Request, @Res() response: Response) {
    const result = await this.laboratory.downloadLatestReport(actor, resultId, req.ip ?? '', String(req.id));
    response.setHeader('Content-Type', result.mimeType);
    response.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${result.fileName}`);
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    result.stream.once('error', (error: Error) => response.destroy(error));
    result.stream.pipe(response);
  }
}
