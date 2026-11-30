import { MedicationAdministrationStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsEnum, IsInt, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreatePrescriptionItemDto {
  @ApiProperty({ format: 'uuid', description: 'Medicine from the same-hospital catalogue' })
  @IsUUID()
  medicineId!: string;

  @ApiProperty({ example: '500 mg', description: 'Exact Doctor-prescribed dosage; not a recommendation or conversion' })
  @IsString()
  @MaxLength(120)
  @Matches(/^\d+(?:\.\d+)?\s*(?:mg|mcg|g|mL|mL[/-]hr|units?|%)$/i)
  dosage!: string;

  @ApiProperty({ enum: ['OD', 'BD', 'TDS', 'QID', 'SOS'], description: 'Exact Doctor-prescribed frequency code' })
  @IsString()
  @Matches(/^(?:OD|BD|TDS|QID|SOS)$/)
  frequency!: 'OD' | 'BD' | 'TDS' | 'QID' | 'SOS';

  @ApiProperty({ minimum: 1, description: 'Duration in whole days' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  durationDays!: number;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  specialInstructions?: string;

  @ApiPropertyOptional({ minimum: 0.001 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity?: number;

  @ApiPropertyOptional({ maxLength: 32, example: 'tablets' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  quantityUnit?: string;

  @ApiPropertyOptional({ maxLength: 80, example: 'Oral' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  routeOfAdministration?: string;

  @ApiPropertyOptional({ minimum: 0, maximum: 12, default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(12)
  refillsRemaining?: number;
}

export class CreatePrescriptionDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Optional client idempotency key; server derives one if omitted' })
  @IsOptional()
  @IsUUID()
  idempotencyKey?: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  appointmentId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  medicalRecordId!: string;

  @ApiProperty({ type: CreatePrescriptionItemDto, isArray: true })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreatePrescriptionItemDto)
  items!: CreatePrescriptionItemDto[];
}

export class PrescriptionListQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  patientId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  appointmentId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  medicalRecordId?: string;

  @ApiPropertyOptional({ type: Number, minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @ApiPropertyOptional({ type: Number, minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  pageSize = 20;
}

export class CreateMedicationAdministrationDto {
  @IsUUID() prescriptionId!: string;
  @IsUUID() prescriptionItemId!: string;
  @IsUUID() patientId!: string;
  @IsEnum(MedicationAdministrationStatus) status!: MedicationAdministrationStatus;
  @IsOptional() @IsString() @MaxLength(2000) reason?: string;
  @IsOptional() @IsString() @MaxLength(100) idempotencyKey?: string;
}

export class CorrectMedicationAdministrationDto {
  @IsEnum(MedicationAdministrationStatus) status!: MedicationAdministrationStatus;
  @IsOptional() @IsString() @MaxLength(2000) reason?: string;
  @IsString() @MinLength(1) @MaxLength(2000) correctionReason!: string;
}

export class MedicineSearchQueryDto {
  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;

  @ApiPropertyOptional({ type: Number, minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @ApiPropertyOptional({ type: Number, minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  pageSize = 20;
}
