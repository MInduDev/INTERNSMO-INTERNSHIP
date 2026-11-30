import { NotificationChannel } from '@prisma/client';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsInt, Max, Min, IsOptional } from 'class-validator';

export class UpdateNotificationPreferenceDto {
  @ApiProperty({ description: "Whether this authenticated user's channel preference is enabled" })
  @IsBoolean()
  enabled!: boolean;
}

export class NotificationListQueryDto {
  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 20;

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;
}

export { NotificationChannel };
