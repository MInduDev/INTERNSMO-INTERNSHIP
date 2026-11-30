import { Controller, Get, Param, ParseUUIDPipe, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Body } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { Request, Response } from 'express';
import { AuthenticatedActor } from '../../common/auth-types';
import { RolesGuard } from '../../common/authorization.guards';
import { CurrentActor } from '../../common/current-actor.decorator';
import { Roles } from '../../common/roles.decorator';
import { CorrectMedicationAdministrationDto, CreateMedicationAdministrationDto, CreatePrescriptionDto, MedicineSearchQueryDto, PrescriptionListQueryDto } from './prescriptions.dto';
import { PrescriptionsService } from './prescriptions.service';

@ApiTags('prescriptions')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'), RolesGuard)
@Controller({ path: 'prescriptions', version: '1' })
export class PrescriptionsController {
  constructor(private readonly prescriptions: PrescriptionsService) {}

  @Post()
  @Roles(UserRole.DOCTOR)
  @ApiOperation({ summary: 'Create and sign an immutable prescription for an assigned in-progress encounter' })
  create(@CurrentActor() actor: AuthenticatedActor, @Body() dto: CreatePrescriptionDto, @Req() req: Request) {
    return this.prescriptions.create(actor, dto, req.ip ?? '', String(req.id));
  }

  @Get()
  @Roles(UserRole.DOCTOR, UserRole.PHARMACIST, UserRole.PATIENT)
  @ApiOperation({ summary: 'List prescriptions within the authenticated Doctor or Patient scope' })
  list(@CurrentActor() actor: AuthenticatedActor, @Query() query: PrescriptionListQueryDto, @Req() req: Request) {
    return this.prescriptions.list(actor, query, req.ip ?? '', String(req.id));
  }

  @Get(':id')
  @Roles(UserRole.DOCTOR, UserRole.PHARMACIST, UserRole.PATIENT)
  @ApiOperation({ summary: 'Retrieve a prescription after encounter, patient, and tenant checks' })
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentActor() actor: AuthenticatedActor, @Req() req: Request) {
    return this.prescriptions.get(actor, id, req.ip ?? '', String(req.id));
  }

  @Get(':id/history')
  @Roles(UserRole.DOCTOR, UserRole.PHARMACIST, UserRole.PATIENT)
  @ApiOperation({ summary: 'Read immutable prescription contents and audit history' })
  history(@Param('id', ParseUUIDPipe) id: string, @CurrentActor() actor: AuthenticatedActor, @Req() req: Request) {
    return this.prescriptions.history(actor, id, req.ip ?? '', String(req.id));
  }

  @Get(':id/pdf')
  @Roles(UserRole.DOCTOR, UserRole.PHARMACIST, UserRole.PATIENT)
  @ApiOperation({ summary: 'Download the authorized signed prescription PDF' })
  async pdf(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentActor() actor: AuthenticatedActor,
    @Req() req: Request,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.prescriptions.downloadPdf(actor, id, req.ip ?? '', String(req.id));
    response.setHeader('Content-Type', 'application/pdf');
    response.setHeader('Content-Disposition', `inline; filename*=UTF-8''prescription-${id}.pdf`);
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    result.stream.once('error', (error: Error) => response.destroy(error));
    result.stream.pipe(response);
  }

  @Post('administrations')
  @Roles(UserRole.NURSE)
  createAdministration(@CurrentActor() actor: AuthenticatedActor, @Body() dto: CreateMedicationAdministrationDto, @Req() req: Request) {
    return this.prescriptions.createMedicationAdministration(actor, dto, req.ip ?? '', String(req.id));
  }

  @Get(':prescriptionId/administrations')
  @Roles(UserRole.NURSE, UserRole.DOCTOR)
  listAdministrations(@Param('prescriptionId', ParseUUIDPipe) prescriptionId: string, @CurrentActor() actor: AuthenticatedActor) {
    return this.prescriptions.listMedicationAdministrations(actor, prescriptionId);
  }

  @Post('administrations/:administrationId/corrections')
  @Roles(UserRole.NURSE)
  correctAdministration(@Param('administrationId', ParseUUIDPipe) administrationId: string, @CurrentActor() actor: AuthenticatedActor, @Body() dto: CorrectMedicationAdministrationDto, @Req() req: Request) {
    return this.prescriptions.correctMedicationAdministration(actor, administrationId, dto, req.ip ?? '', String(req.id));
  }
}

@ApiTags('medicines')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'), RolesGuard)
@Controller({ path: 'medicines', version: '1' })
export class MedicinesController {
  constructor(private readonly prescriptions: PrescriptionsService) {}

  @Get()
  @Roles(UserRole.DOCTOR, UserRole.PHARMACIST)
  @ApiOperation({ summary: 'Search the active same-hospital medicine catalogue' })
  search(@CurrentActor() actor: AuthenticatedActor, @Query() query: MedicineSearchQueryDto) {
    return this.prescriptions.searchMedicines(actor, query);
  }
}
