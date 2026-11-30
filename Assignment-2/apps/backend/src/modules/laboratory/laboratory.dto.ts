import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateLabOrderDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() appointmentId!: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID() medicalRecordId!: string;
  @ApiProperty({ type: String, isArray: true }) @IsArray() @ArrayMinSize(1) @IsUUID(undefined, { each: true }) labTestIds!: string[];
}

export class CreateReferenceRangeDto {
  @ApiProperty({ maxLength: 80 }) @IsString() @MaxLength(80) analyteCode!: string;
  @ApiProperty({ maxLength: 160 }) @IsString() @MaxLength(160) analyteName!: string;
  @ApiProperty({ enum: ['ANY', 'MALE', 'FEMALE'] }) @IsIn(['ANY', 'MALE', 'FEMALE']) sexCategory!: 'ANY' | 'MALE' | 'FEMALE';
  @ApiPropertyOptional({ type: Number }) @IsOptional() @Type(() => Number) @IsNumber() lowerBound?: number;
  @ApiPropertyOptional({ type: Number }) @IsOptional() @Type(() => Number) @IsNumber() upperBound?: number;
  @ApiProperty({ maxLength: 32 }) @IsString() @MaxLength(32) unit!: string;
}

export class CreateLabTestDto {
  @ApiProperty({ maxLength: 40 }) @IsString() @MinLength(1) @MaxLength(40) code!: string;
  @ApiProperty({ maxLength: 160 }) @IsString() @MinLength(1) @MaxLength(160) name!: string;
  @ApiProperty({ maxLength: 80 }) @IsString() @MinLength(1) @MaxLength(80) testType!: string;
  @ApiProperty({ type: Number, minimum: 0 }) @Type(() => Number) @IsNumber() @Min(0) price!: number;
  @ApiPropertyOptional({ type: CreateReferenceRangeDto, isArray: true })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateReferenceRangeDto)
  referenceRanges?: CreateReferenceRangeDto[];
}

export class CollectLabSampleDto {
  @ApiProperty({ maxLength: 100, example: 'LAB-A-20261120-0001' })
  @IsString() @MinLength(1) @MaxLength(100) sampleIdentifier!: string;
}

export class LabObservationDto {
  @ApiProperty({ maxLength: 80 }) @IsString() @MaxLength(80) analyteCode!: string;
  @ApiProperty({ maxLength: 160 }) @IsString() @MaxLength(160) analyteName!: string;
  @ApiPropertyOptional({ type: Number }) @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 5 }) valueNumeric?: number;
  @ApiPropertyOptional({ maxLength: 500 }) @IsOptional() @IsString() @MaxLength(500) valueText?: string;
  @ApiPropertyOptional({ maxLength: 32 }) @IsOptional() @IsString() @MaxLength(32) unit?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() referenceRangeId?: string;
}

export class CreateLabResultDto {
  @ApiPropertyOptional({ maxLength: 500 }) @IsOptional() @IsString() @MaxLength(500) revisionReason?: string;
  @ApiProperty({ type: LabObservationDto, isArray: true }) @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => LabObservationDto) observations!: LabObservationDto[];
  @ApiPropertyOptional({ enum: ['DRAFT', 'SUBMITTED'], default: 'DRAFT' }) @IsOptional() @IsIn(['DRAFT', 'SUBMITTED']) initialStatus?: 'DRAFT' | 'SUBMITTED';
}

export class PatchLabOrderResultDto extends CreateLabResultDto {
  @ApiProperty({ format: 'uuid', description: 'The LabOrderTest line being reported' })
  @IsUUID()
  testId!: string;
}

export class SubmitLabResultDto {}

export class ReviewLabResultDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] }) @IsIn(['APPROVED', 'REJECTED']) status!: 'APPROVED' | 'REJECTED';
  @ApiPropertyOptional({ maxLength: 500 }) @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class LabOrderListQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() patientId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() appointmentId?: string;
  @ApiPropertyOptional({ enum: ['ORDERED', 'SAMPLE_COLLECTED', 'PROCESSING', 'RESULTS_UPLOADED', 'APPROVED', 'CANCELLED'] })
  @IsOptional() @IsIn(['ORDERED', 'SAMPLE_COLLECTED', 'PROCESSING', 'RESULTS_UPLOADED', 'APPROVED', 'CANCELLED']) status?: string;
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @ApiPropertyOptional({ default: 20 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
}
