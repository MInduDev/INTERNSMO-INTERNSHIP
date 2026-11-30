import { MedicalEntryType } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsDefined, IsEnum, IsInt, IsNotEmpty, IsObject, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class StartEncounterDto {
  @ApiProperty({ format: 'uuid', description: 'Confirmed appointment to start; the authenticated Doctor must be assigned' })
  @IsUUID() appointmentId!: string;
}

export class AppendClinicalEntryDto {
  @ApiProperty({ enum: MedicalEntryType, description: 'VITALS uses the vitals object; all other types use an encrypted payload' })
  @IsEnum(MedicalEntryType) entryType!: MedicalEntryType;

  @ApiPropertyOptional({ type: 'object', additionalProperties: true, description: 'Type-specific clinical data. BMI is not accepted; it is calculated from height and weight.' })
  @IsOptional() @IsObject() payload?: Record<string, unknown>;

  @ApiPropertyOptional({ type: 'object', additionalProperties: { type: 'number' }, description: 'Units are encoded in field names: mmHg, bpm, degrees C, percent, cm, kg.' })
  @IsOptional() @IsObject() vitals?: Record<string, unknown>;
}

export class AmendClinicalEntryDto {
  @ApiProperty({ maxLength: 81, description: 'Top-level field name from the immutable entry payload' })
  @IsString() @Matches(/^[A-Za-z][A-Za-z0-9_]{0,80}$/) @MaxLength(81)
  targetFieldPath!: string;
  @ApiProperty({ description: 'Replacement JSON value; previous value remains recorded in the amendment history' })
  @IsDefined()
  correctedValue!: unknown;
  @ApiProperty({ minLength: 1, maxLength: 2000 })
  @IsString() @IsNotEmpty() @MinLength(1) @MaxLength(2000)
  reason!: string;
}

export class MedicalRecordListQueryDto {
  @ApiPropertyOptional({ type: Number, minimum: 1, default: 1 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @ApiPropertyOptional({ type: Number, minimum: 1, maximum: 100, default: 20 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
}
