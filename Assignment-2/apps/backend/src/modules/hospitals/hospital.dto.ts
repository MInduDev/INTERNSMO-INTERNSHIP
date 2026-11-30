import { UserRole } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsBoolean, IsEmail, IsEnum, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class OnboardHospitalDto {
  @IsString() @Length(1, 200) name!: string;
  @IsString() @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) @MaxLength(100) slug!: string;
  @IsString() @Length(1, 64) timezone!: string;
  @IsEmail() @MaxLength(320) adminEmail!: string;
  @IsString() @Length(1, 100) adminFirstName!: string;
  @IsString() @Length(1, 100) adminLastName!: string;
}

export class ProvisionStaffDto {
  @IsEmail() @MaxLength(320) email!: string;
  @IsString() @Length(1, 100) firstName!: string;
  @IsString() @Length(1, 100) lastName!: string;
  @IsEnum(UserRole) role!: UserRole;
  @IsOptional() @IsString() @Length(1, 120) specialization?: string;
  @IsOptional() @IsString() @MaxLength(80) licenseNumber?: string;
  @IsOptional() @IsUUID() departmentId?: string;
}

export class UpdateStaffDto {
  @IsOptional() @IsString() @Length(1, 100) firstName?: string;
  @IsOptional() @IsString() @Length(1, 100) lastName?: string;
  @IsOptional() @IsString() @MaxLength(32) phone?: string | null;
}

export class UpdateDoctorDto extends UpdateStaffDto {
  @IsOptional() @IsString() @Length(1, 120) specialization?: string;
  @IsOptional() @IsString() @MaxLength(80) licenseNumber?: string | null;
  @IsOptional() @IsUUID() departmentId?: string | null;
}

export class UpdateAccountStatusDto {
  @IsBoolean() isActive!: boolean;
}

export class CreateDepartmentDto {
  @IsString() @Length(1, 120) name!: string;
  @IsOptional() @IsString() @Length(1, 32) code?: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string;
  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) consultationFee?: number;
}

export class UpdateDepartmentDto {
  @IsOptional() @IsString() @Length(1, 120) name?: string;
  @IsOptional() @IsString() @Length(1, 32) code?: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string;
  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) consultationFee?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class CreateRoomDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Optional same-hospital Department for occupancy reporting' })
  @IsOptional() @IsUUID() departmentId?: string;
  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 1 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) totalBeds = 1;
  @IsString() @Length(1, 40) code!: string;
  @IsOptional() @IsString() @Length(1, 120) name?: string;
  @IsOptional() @IsString() @Length(1, 40) floorLabel?: string;
}

export class CreateBedDto {
  @IsUUID() roomId!: string;
  @IsString() @Length(1, 40) label!: string;
}

export class AssignBedDto {
  @IsUUID() patientId!: string;
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class CreateNurseAssignmentDto {
  @IsUUID() nurseUserId!: string;
  @IsUUID() patientId!: string;
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class ReassignNurseAssignmentDto {
  @IsUUID() nurseUserId!: string;
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class EndNurseAssignmentDto {
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class UpdateHospitalStatusDto {
  @IsBoolean() isActive!: boolean;
}

export enum SubscriptionPlan {
  STARTER = 'STARTER',
  PROFESSIONAL = 'PROFESSIONAL',
  ENTERPRISE = 'ENTERPRISE',
}

export enum SubscriptionStatus {
  TRIAL = 'TRIAL',
  ACTIVE = 'ACTIVE',
  PAST_DUE = 'PAST_DUE',
  CANCELLED = 'CANCELLED',
}

export class UpdateHospitalSubscriptionDto {
  @IsEnum(SubscriptionPlan) plan!: SubscriptionPlan;
  @IsEnum(SubscriptionStatus) status!: SubscriptionStatus;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

export class ListPaginationQueryDto {
  @ApiPropertyOptional({ maxLength: 120 }) @IsOptional() @IsString() @MaxLength(120) search?: string;
  @ApiPropertyOptional({ minimum: 1, maximum: 1000000 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000000) page?: number;
  @ApiPropertyOptional({ minimum: 1, maximum: 500 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) pageSize?: number;
  @ApiPropertyOptional({ enum: ['true', 'false'], description: 'Hospital Admin only: include inactive departments' }) @IsOptional() @IsIn(['true', 'false']) includeInactive?: string;
}

export class DoctorDirectoryQueryDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Must match the authenticated user hospital' })
  @IsOptional() @IsUUID() hospitalId?: string;

  @ApiPropertyOptional({ description: 'Filter by doctor specialisation' })
  @IsOptional() @IsString() @MaxLength(120) specialisation?: string;

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
}

