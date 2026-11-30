import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

export enum SearchCategory {
  ALL = 'ALL',
  PATIENTS = 'PATIENTS',
  DOCTORS = 'DOCTORS',
  MEDICINES = 'MEDICINES',
}

export class UnifiedSearchQueryDto {
  @ApiProperty({ description: 'Search term (minimum 1 char)', example: 'paracetamol' })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  q!: string;

  @ApiPropertyOptional({ enum: SearchCategory, default: SearchCategory.ALL })
  @IsOptional()
  @IsEnum(SearchCategory)
  category?: SearchCategory = SearchCategory.ALL;

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ default: 10, minimum: 1, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize?: number = 10;
}
