import { BadRequestException, Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { UserRole } from '@prisma/client';
import { AuthenticatedActor } from '../../common/auth-types';
import { CurrentActor } from '../../common/current-actor.decorator';
import { Roles } from '../../common/roles.decorator';
import { RolesGuard } from '../../common/authorization.guards';
import { CreateMedicineDto, DispensePrescriptionDto, PharmacySearchQueryDto, QuarantineStockDto, ReceiveMedicineBatchDto, ReleaseQuarantineDto, StockAdjustmentDto, UpdateMedicineDto, WriteOffStockDto } from './pharmacy.dto';
import { PharmacyService } from './pharmacy.service';

@ApiTags('pharmacy')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'), RolesGuard)
@Controller({ path: 'pharmacy', version: '1' })
export class PharmacyController {
  constructor(private readonly pharmacy: PharmacyService) {}

  @Post('medicines')
  @Roles(UserRole.PHARMACIST)
  createMedicine(@CurrentActor() actor: AuthenticatedActor, @Body() dto: CreateMedicineDto, @Req() req: Request) {
    return this.pharmacy.createMedicine(actor, dto, req.ip ?? '', String(req.id));
  }

  @Patch('medicines/:id')
  @Roles(UserRole.PHARMACIST)
  updateMedicine(@CurrentActor() actor: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateMedicineDto, @Req() req: Request) {
    return this.pharmacy.updateMedicine(actor, id, dto, req.ip ?? '', String(req.id));
  }

  @Get('medicines')
  @Roles(UserRole.DOCTOR, UserRole.PHARMACIST)
  searchMedicines(@CurrentActor() actor: AuthenticatedActor, @Query() query: PharmacySearchQueryDto) {
    return this.pharmacy.searchMedicines(actor, query);
  }

  @Get('medicines/:id')
  @Roles(UserRole.DOCTOR, UserRole.PHARMACIST)
  getMedicine(@CurrentActor() actor: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.pharmacy.getMedicine(actor, id);
  }

  @Post('batches/receive')
  @Roles(UserRole.PHARMACIST)
  receive(@CurrentActor() actor: AuthenticatedActor, @Body() dto: ReceiveMedicineBatchDto, @Req() req: Request) {
    return this.pharmacy.receiveBatch(actor, dto, req.ip ?? '', String(req.id));
  }

  @Get('batches')
  @Roles(UserRole.PHARMACIST)
  batches(@CurrentActor() actor: AuthenticatedActor, @Query() query: PharmacySearchQueryDto) {
    return this.pharmacy.listBatches(actor, query);
  }

  @Post('batches/:id/adjust')
  @Roles(UserRole.PHARMACIST)
  adjust(@CurrentActor() actor: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StockAdjustmentDto, @Req() req: Request) {
    return this.pharmacy.adjustStock(actor, id, dto, req.ip ?? '', String(req.id));
  }

  @Post('batches/:id/quarantine')
  @Roles(UserRole.PHARMACIST)
  quarantine(@CurrentActor() actor: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: QuarantineStockDto, @Req() req: Request) {
    return this.pharmacy.quarantineExpired(actor, id, dto, req.ip ?? '', String(req.id));
  }

  @Post('batches/:id/release')
  @Roles(UserRole.PHARMACIST)
  release(@CurrentActor() actor: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReleaseQuarantineDto, @Req() req: Request) {
    return this.pharmacy.releaseQuarantine(actor, id, dto, req.ip ?? '', String(req.id));
  }

  @Post('batches/:id/write-off')
  @Roles(UserRole.PHARMACIST)
  writeOff(@CurrentActor() actor: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: WriteOffStockDto, @Req() req: Request) {
    return this.pharmacy.writeOff(actor, id, dto, req.ip ?? '', String(req.id));
  }

  @Post('prescriptions/:id/dispense')
  @Roles(UserRole.PHARMACIST)
  @ApiOperation({ summary: 'Dispense a signed prescription item using FIFO, atomically and immutably' })
  dispense(@CurrentActor() actor: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DispensePrescriptionDto, @Req() req: Request) {
    return this.pharmacy.dispensePrescription(actor, id, dto, req.ip ?? '', String(req.id));
  }

  @Get('low-stock')
  @Roles(UserRole.PHARMACIST, UserRole.HOSPITAL_ADMIN)
  @ApiOperation({ summary: 'List same-hospital low-stock alerts for Pharmacists and Hospital Admins' })
  lowStock(@CurrentActor() actor: AuthenticatedActor) {
    return this.pharmacy.listLowStock(actor);
  }

  @Get('expiry-alerts')
  @Roles(UserRole.PHARMACIST)
  expiryAlerts(@CurrentActor() actor: AuthenticatedActor, @Query('days') days = '30') {
    const parsed = Number(days);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 365) throw new BadRequestException({ code: 'INVALID_EXPIRY_RANGE', message: 'days must be between 1 and 365' });
    return this.pharmacy.listExpiryAlerts(actor, parsed);
  }

  @Get('movements')
  @Roles(UserRole.PHARMACIST)
  movements(@CurrentActor() actor: AuthenticatedActor, @Query() query: PharmacySearchQueryDto) {
    return this.pharmacy.listMovements(actor, query);
  }
}
