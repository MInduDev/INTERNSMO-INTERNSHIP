import { Type } from 'class-transformer';
import { ArrayNotEmpty, IsEnum, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { InvoiceItemCategory, InvoiceStatus } from '@prisma/client';

export class CreateInvoiceItemDto {
  @ApiProperty({ enum: InvoiceItemCategory }) @IsEnum(InvoiceItemCategory) category!: InvoiceItemCategory;
  @ApiPropertyOptional({ maxLength: 250 }) @IsOptional() @IsString() @MaxLength(250) description?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(/^\d+(?:\.\d{1,2})?$/) unitPrice?: string;
  @ApiProperty({ example: '1.000' }) @Matches(/^\d+(?:\.\d{1,3})?$/) quantity!: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() sourceId?: string;
  @ApiPropertyOptional({ maxLength: 160 }) @IsOptional() @IsString() @MaxLength(160) sourceKey?: string;
}

export class CreateInvoiceDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() appointmentId!: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID() patientId!: string;
  @ApiProperty({ type: [CreateInvoiceItemDto] }) @ArrayNotEmpty() @ValidateNested({ each: true }) @Type(() => CreateInvoiceItemDto) items!: CreateInvoiceItemDto[];
  @ApiPropertyOptional({ default: '0.00' }) @IsOptional() @Matches(/^\d+(?:\.\d{1,2})?$/) discountAmount = '0.00';
  @ApiPropertyOptional({ default: '0.00' }) @IsOptional() @Matches(/^\d+(?:\.\d{1,2})?$/) taxAmount = '0.00';
}

export class AddInvoiceItemsDto {
  @ApiProperty({ type: [CreateInvoiceItemDto] }) @ArrayNotEmpty() @ValidateNested({ each: true }) @Type(() => CreateInvoiceItemDto) items!: CreateInvoiceItemDto[];
}

export class InvoiceListQueryDto {
  @ApiPropertyOptional({ enum: InvoiceStatus }) @IsOptional() @IsEnum(InvoiceStatus) status?: InvoiceStatus;
  @ApiPropertyOptional({ maxLength: 80 }) @IsOptional() @IsString() @MaxLength(80) search?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() patientId?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() appointmentId?: string;
  @ApiPropertyOptional({ description: 'Inclusive hospital-local date (YYYY-MM-DD) or an ISO timestamp' }) @IsOptional() @IsString() @Matches(/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2}))?$/) from?: string;
  @ApiPropertyOptional({ description: 'Inclusive hospital-local date (YYYY-MM-DD) or an ISO timestamp' }) @IsOptional() @IsString() @Matches(/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2}))?$/) to?: string;
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @ApiPropertyOptional({ default: 20 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
}
