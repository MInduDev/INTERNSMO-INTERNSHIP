import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PaymentAttemptStatus, PaymentMethod } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsUUID, IsOptional, IsString, MaxLength, IsInt, Min, Max, Matches, IsEnum } from 'class-validator';

export class PaymentHistoryQueryDto {
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize: number = 20;

  @ApiPropertyOptional({ format: 'date', description: 'Hospital-local initiated-at lower date (inclusive)' })
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/)
  from?: string;

  @ApiPropertyOptional({ format: 'date', description: 'Hospital-local initiated-at upper date (inclusive)' })
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/)
  to?: string;

  @ApiPropertyOptional({ enum: PaymentAttemptStatus })
  @IsOptional() @IsEnum(PaymentAttemptStatus)
  status?: PaymentAttemptStatus;

  @ApiPropertyOptional({ enum: PaymentMethod })
  @IsOptional() @IsEnum(PaymentMethod)
  method?: PaymentMethod;
}

export class InitiatePaymentDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() invoiceId!: string;
  @ApiPropertyOptional({ maxLength: 120 }) @IsOptional() @IsString() @MaxLength(120) idempotencyKey?: string;
}

export class VerifyRazorpayPaymentDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() paymentAttemptId!: string;
  @ApiProperty({ maxLength: 120 }) @IsString() @MaxLength(120) razorpayOrderId!: string;
  @ApiProperty({ maxLength: 120 }) @IsString() @MaxLength(120) razorpayPaymentId!: string;
  @ApiProperty({ maxLength: 128 }) @IsString() @MaxLength(128) razorpaySignature!: string;
}

export class CashPaymentDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() invoiceId!: string;
  @ApiPropertyOptional({ maxLength: 120 }) @IsOptional() @IsString() @MaxLength(120) idempotencyKey?: string;
  @ApiPropertyOptional({ maxLength: 250 }) @IsOptional() @IsString() @MaxLength(250) receiptNote?: string;
}
