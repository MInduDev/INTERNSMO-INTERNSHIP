import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateMedicineDto {
  @ApiProperty({ maxLength: 200 }) @IsString() @MaxLength(200) name!: string;
  @ApiProperty({ enum: ['TABLET', 'CAPSULE', 'SYRUP', 'INJECTION', 'TOPICAL'] }) @IsIn(['TABLET', 'CAPSULE', 'SYRUP', 'INJECTION', 'TOPICAL']) form!: 'TABLET' | 'CAPSULE' | 'SYRUP' | 'INJECTION' | 'TOPICAL';
  @ApiPropertyOptional({ maxLength: 80 }) @IsOptional() @IsString() @MaxLength(80) strength?: string;
  @ApiProperty({ maxLength: 32 }) @IsString() @MaxLength(32) stockUnit!: string;
  @ApiProperty({ minimum: 0 }) @Type(() => Number) @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) reorderLevel!: number;
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() isActive?: boolean;
}

export class UpdateMedicineDto {
  @ApiPropertyOptional({ maxLength: 200 }) @IsOptional() @IsString() @MaxLength(200) name?: string;
  @ApiPropertyOptional({ enum: ['TABLET', 'CAPSULE', 'SYRUP', 'INJECTION', 'TOPICAL'] }) @IsOptional() @IsIn(['TABLET', 'CAPSULE', 'SYRUP', 'INJECTION', 'TOPICAL']) form?: 'TABLET' | 'CAPSULE' | 'SYRUP' | 'INJECTION' | 'TOPICAL';
  @ApiPropertyOptional({ maxLength: 80 }) @IsOptional() @IsString() @MaxLength(80) strength?: string;
  @ApiPropertyOptional({ maxLength: 32 }) @IsOptional() @IsString() @MaxLength(32) stockUnit?: string;
  @ApiPropertyOptional({ minimum: 0 }) @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) reorderLevel?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class ReceiveMedicineBatchDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() medicineId!: string;
  @ApiProperty({ maxLength: 80 }) @IsString() @MaxLength(80) batchNumber!: string;
  @ApiProperty({ format: 'date' }) @IsDateString() manufacturedOn!: string;
  @ApiProperty({ format: 'date' }) @IsDateString() expiresOn!: string;
  @ApiProperty({ minimum: 0.001 }) @Type(() => Number) @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) quantity!: number;
  @ApiProperty({ minimum: 0 }) @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) unitCost!: number;
  @ApiProperty({ minimum: 0.01 }) @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) mrp!: number;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() idempotencyKey?: string;
}

export class StockAdjustmentDto {
  @ApiProperty({ description: 'Signed available-stock delta' }) @Type(() => Number) @IsNumber({ maxDecimalPlaces: 3 }) quantityDelta!: number;
  @ApiProperty({ maxLength: 500 }) @IsString() @MaxLength(500) reason!: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() idempotencyKey?: string;
}

export class QuarantineStockDto {
  @ApiPropertyOptional({ maxLength: 500 }) @IsOptional() @IsString() @MaxLength(500) reason?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() idempotencyKey?: string;
}

export class ReleaseQuarantineDto {
  @ApiProperty({ maxLength: 500 }) @IsString() @MaxLength(500) reason!: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() idempotencyKey?: string;
}

export class WriteOffStockDto {
  @ApiProperty({ maxLength: 500 }) @IsString() @MaxLength(500) reason!: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() idempotencyKey?: string;
}

export class DispensePrescriptionItemDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() prescriptionItemId!: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() idempotencyKey?: string;
}

export class DispensePrescriptionDto {
  @ApiProperty({ type: DispensePrescriptionItemDto, isArray: true }) @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => DispensePrescriptionItemDto) items!: DispensePrescriptionItemDto[];
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() idempotencyKey?: string;
}

export class PharmacySearchQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) search?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() medicineId?: string;
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @ApiPropertyOptional({ default: 20 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
}
