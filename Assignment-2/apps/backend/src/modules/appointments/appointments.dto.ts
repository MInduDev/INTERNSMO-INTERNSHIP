import { AppointmentStatus, AvailabilityExceptionKind } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsBoolean, IsDateString, IsEnum, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class AvailabilityQueryDto {
  @ApiProperty({ format: 'uuid', description: 'Doctor profile ID' })
  @IsUUID() doctorId!: string;
  @ApiProperty({ format: 'uuid', description: 'Department ID for the requested schedule' })
  @IsUUID() departmentId!: string;
  @ApiProperty({ format: 'date', example: '2026-12-01', description: 'First hospital-local date to search, inclusive' })
  @IsDateString() from!: string;
  @ApiProperty({ format: 'date', example: '2026-12-07', description: 'Last hospital-local date to search, inclusive' })
  @IsDateString() to!: string;
  @ApiPropertyOptional({ format: 'uuid', description: 'Must match the authenticated hospital' })
  @IsOptional() @IsUUID() hospitalId?: string;
}

export class AppointmentListQueryDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Must match the authenticated hospital' })
  @IsOptional() @IsUUID() hospitalId?: string;
  @ApiPropertyOptional({ format: 'uuid', description: 'Filter by doctor; Doctors can only select their own profile' })
  @IsOptional() @IsUUID() doctorId?: string;
  @ApiPropertyOptional({ format: 'uuid', description: 'Filter by patient within the caller authorized scope' })
  @IsOptional() @IsUUID() patientId?: string;
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional() @IsUUID() departmentId?: string;
  @ApiPropertyOptional({ enum: AppointmentStatus })
  @IsOptional() @IsEnum(AppointmentStatus) status?: AppointmentStatus;
  @ApiPropertyOptional({ format: 'date-time', description: 'Inclusive lower bound for appointment start time' })
  @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional({ format: 'date-time', description: 'Inclusive upper bound for appointment start time' })
  @IsOptional() @IsDateString() to?: string;
  @ApiPropertyOptional({ type: Number, minimum: 1, default: 1 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @ApiPropertyOptional({ type: Number, minimum: 1, maximum: 100, default: 20 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
}

export class BookAppointmentDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID() doctorId!: string;
  @ApiProperty({ format: 'uuid' })
  @IsUUID() departmentId!: string;
  @ApiPropertyOptional({ format: 'uuid', description: 'Required when booking as a Receptionist; Patients may only supply their own profile ID' })
  @IsOptional() @IsUUID() patientId?: string;
  @ApiProperty({ format: 'date-time', description: 'Timezone-qualified appointment instant' })
  @IsDateString() startAt!: string;
  @ApiProperty({ format: 'date-time', description: 'Timezone-qualified appointment instant; must be after startAt' })
  @IsDateString() endAt!: string;
  @ApiPropertyOptional({ default: false, description: 'Emergency bookings bypass schedule availability but never overlap checks' })
  @IsOptional() @IsBoolean() isEmergency = false;
}

export class RescheduleAppointmentDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID() doctorId!: string;
  @ApiProperty({ format: 'uuid' })
  @IsUUID() departmentId!: string;
  @ApiProperty({ format: 'date-time', description: 'Timezone-qualified appointment instant' })
  @IsDateString() startAt!: string;
  @ApiProperty({ format: 'date-time', description: 'Timezone-qualified appointment instant; must be after startAt' })
  @IsDateString() endAt!: string;
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class AppointmentStatusDto {
  @ApiProperty({ enum: AppointmentStatus })
  @IsEnum(AppointmentStatus) status!: AppointmentStatus;
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional() @IsString() @MaxLength(500) cancellationReason?: string;
}

export class CreateAvailabilityDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID() departmentId!: string;
  @ApiProperty({ type: Number, minimum: 1, maximum: 7, description: 'ISO weekday: Monday=1 through Sunday=7' })
  @Type(() => Number) @IsInt() @Min(1) @Max(7) weekday!: number;
  @ApiProperty({ pattern: '^([01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d$', example: '09:00:00' })
  @Matches(/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/) startLocalTime!: string;
  @ApiProperty({ pattern: '^([01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d$', example: '17:00:00' })
  @Matches(/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/) endLocalTime!: string;
  @ApiProperty({ type: Number, minimum: 1, maximum: 1440 })
  @Type(() => Number) @IsInt() @Min(1) @Max(1440) slotMinutes!: number;
  @ApiProperty({ format: 'date', example: '2026-12-01' })
  @IsDateString() effectiveFrom!: string;
  @ApiPropertyOptional({ format: 'date', example: '2027-01-31' })
  @IsOptional() @IsDateString() effectiveTo?: string;
}

export class UpdateAvailabilityDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional() @IsUUID() departmentId?: string;
  @ApiPropertyOptional({ type: Number, minimum: 1, maximum: 7 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(7) weekday?: number;
  @ApiPropertyOptional({ pattern: '^([01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d$' })
  @IsOptional() @Matches(/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/) startLocalTime?: string;
  @ApiPropertyOptional({ pattern: '^([01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d' })
  @IsOptional() @Matches(/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/) endLocalTime?: string;
  @ApiPropertyOptional({ type: Number, minimum: 1, maximum: 1440 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1440) slotMinutes?: number;
  @ApiPropertyOptional({ format: 'date' })
  @IsOptional() @IsDateString() effectiveFrom?: string;
  @ApiPropertyOptional({ format: 'date' })
  @IsOptional() @IsDateString() effectiveTo?: string;
  @ApiPropertyOptional()
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class AvailabilityExceptionDto {
  @ApiProperty({ format: 'date', example: '2026-12-25' })
  @IsDateString() exceptionDate!: string;
  @ApiProperty({ enum: AvailabilityExceptionKind })
  @IsEnum(AvailabilityExceptionKind) kind!: AvailabilityExceptionKind;
  @ApiPropertyOptional({ pattern: '^([01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d' })
  @IsOptional() @Matches(/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/) startLocalTime?: string;
  @ApiPropertyOptional({ pattern: '^([01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d$' })
  @IsOptional() @Matches(/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/) endLocalTime?: string;
  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional() @IsString() @MaxLength(300) reason?: string;
}

export class SetFollowUpDto {
  @ApiProperty({ format: 'date-time', description: 'Recommended follow-up date in ISO-8601 format' })
  @IsDateString() followUpDate!: string;
  @ApiPropertyOptional({ maxLength: 500, description: 'Optional clinical note for the follow-up' })
  @IsOptional() @IsString() @MaxLength(500) followUpNote?: string;
}

export class FollowUpListQueryDto {
  @ApiPropertyOptional({ format: 'date-time', description: 'Inclusive lower bound for follow-up date' })
  @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional({ format: 'date-time', description: 'Inclusive upper bound for follow-up date' })
  @IsOptional() @IsDateString() to?: string;
  @ApiPropertyOptional({ type: Number, minimum: 1, default: 1 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @ApiPropertyOptional({ type: Number, minimum: 1, maximum: 100, default: 20 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
}
