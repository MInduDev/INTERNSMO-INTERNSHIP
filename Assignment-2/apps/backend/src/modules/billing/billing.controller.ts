import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { UserRole } from '@prisma/client';
import { AuthenticatedActor } from '../../common/auth-types';
import { CurrentActor } from '../../common/current-actor.decorator';
import { Roles } from '../../common/roles.decorator';
import { RolesGuard } from '../../common/authorization.guards';
import { AddInvoiceItemsDto, CreateInvoiceDto, InvoiceListQueryDto } from './billing.dto';
import { BillingService } from './billing.service';

@ApiTags('billing')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'), RolesGuard)
@Controller({ path: 'invoices', version: '1' })
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Post()
  @Roles(UserRole.RECEPTIONIST, UserRole.ACCOUNTANT)
  @ApiOperation({ summary: 'Create a same-hospital draft invoice for one appointment from validated service lines' })
  create(@CurrentActor() actor: AuthenticatedActor, @Body() dto: CreateInvoiceDto, @Req() req: Request) {
    return this.billing.create(actor, dto, req.ip ?? '', String(req.id));
  }

  @Post(':id/items')
  @Roles(UserRole.RECEPTIONIST, UserRole.ACCOUNTANT)
  @ApiOperation({ summary: 'Add validated service lines to a same-hospital draft invoice' })
  addItems(@CurrentActor() actor: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AddInvoiceItemsDto, @Req() req: Request) {
    return this.billing.addItems(actor, id, dto, req.ip ?? '', String(req.id));
  }

  @Get()
  @Roles(UserRole.SUPER_ADMIN, UserRole.HOSPITAL_ADMIN, UserRole.RECEPTIONIST, UserRole.ACCOUNTANT, UserRole.PATIENT, UserRole.DOCTOR)
  @ApiOperation({ summary: 'List invoices visible to the authenticated role with pagination and optional filters' })
  list(@CurrentActor() actor: AuthenticatedActor, @Query() query: InvoiceListQueryDto, @Req() req: Request) {
    return this.billing.list(actor, query, req.ip ?? '', String(req.id));
  }

  @Get(':id')
  @Roles(UserRole.SUPER_ADMIN, UserRole.HOSPITAL_ADMIN, UserRole.RECEPTIONIST, UserRole.ACCOUNTANT, UserRole.PATIENT, UserRole.DOCTOR)
  @ApiOperation({ summary: 'Read an invoice after tenant and patient/doctor ownership checks' })
  get(@CurrentActor() actor: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.billing.get(actor, id, req.ip ?? '', String(req.id));
  }

  @Get('reports/summary')
  @Roles(UserRole.HOSPITAL_ADMIN, UserRole.ACCOUNTANT)
  @ApiOperation({ summary: 'Summarize invoice values and counts by currency and status for a hospital-local period' })
  report(@CurrentActor() actor: AuthenticatedActor, @Query() query: InvoiceListQueryDto, @Req() req: Request) {
    return this.billing.report(actor, query, req.ip ?? '', String(req.id));
  }

  @Get(':id/history')
  @Roles(UserRole.SUPER_ADMIN, UserRole.HOSPITAL_ADMIN, UserRole.RECEPTIONIST, UserRole.ACCOUNTANT)
  @ApiOperation({ summary: 'Read the audit history for an invoice in the authenticated tenant' })
  history(@CurrentActor() actor: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.billing.history(actor, id, req.ip ?? '', String(req.id));
  }

  @Patch(':id/finalize')
  @Roles(UserRole.RECEPTIONIST, UserRole.ACCOUNTANT)
  @ApiOperation({ summary: 'Finalize a same-hospital draft invoice and notify its patient' })
  finalize(@CurrentActor() actor: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.billing.finalize(actor, id, req.ip ?? '', String(req.id));
  }

}
