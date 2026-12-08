import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { LabOrderStatus } from '@prisma/client';
import { PageQuery } from '../common/pagination';

export class LabParameterDto {
  @IsString() @Length(1, 80) name: string;
  @IsOptional() @IsString() @MaxLength(30) unit?: string;
  @IsOptional() @Type(() => Number) @IsNumber() refLow?: number | null;
  @IsOptional() @Type(() => Number) @IsNumber() refHigh?: number | null;
  @IsOptional() @IsString() @MaxLength(80) refText?: string;
  @IsOptional() @Type(() => Number) @IsInt() sortOrder?: number;
}

export class UpsertLabTestDto {
  @IsString() @Length(2, 20) code: string;
  @IsString() @Length(2, 120) name: string;
  @IsOptional() @IsString() @MaxLength(60) category?: string;
  @IsOptional() @IsString() @MaxLength(60) specimenType?: string;
  @IsOptional() @IsBoolean() isSensitive?: boolean;
  @IsOptional() @IsBoolean() autoRelease?: boolean;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(60) @ValidateNested({ each: true }) @Type(() => LabParameterDto)
  parameters?: LabParameterDto[];
}

export class CreateLabOrderDto {
  @IsUUID() visitId: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @IsUUID('all', { each: true }) labTestIds: string[];
  @IsOptional() @IsString() @MaxLength(1000) clinicalNotes?: string;
}

export class UpdateLabStatusDto {
  @IsIn([LabOrderStatus.SPECIMEN_COLLECTED, LabOrderStatus.IN_PROGRESS, LabOrderStatus.CANCELLED])
  status: LabOrderStatus;
}

export class ResultValueDto {
  @IsString() @Length(1, 80) parameterName: string;
  @IsString() @Length(1, 80) value: string;
  @IsOptional() @IsString() @MaxLength(30) unit?: string;
  @IsOptional() @Type(() => Number) @IsNumber() refLow?: number | null;
  @IsOptional() @Type(() => Number) @IsNumber() refHigh?: number | null;
  @IsOptional() @IsString() @MaxLength(80) refText?: string;
}

export class EnterResultsDto {
  @IsArray() @ArrayMaxSize(60) @ValidateNested({ each: true }) @Type(() => ResultValueDto) values: ResultValueDto[];
  @IsOptional() @IsString() @MaxLength(2000) remarks?: string;
}

export class ReleaseResultDto {
  @IsOptional() @IsString() @MaxLength(2000) interpretation?: string;
  /** For sensitive tests: allow the patient to see the result online (FR-7.11). */
  @IsOptional() @IsBoolean() allowOnline?: boolean;
}

export class LabOrderQuery extends PageQuery {
  @IsOptional() @IsString() status?: string; // one status or comma-separated list
  @IsOptional() @IsUUID() patientId?: string;
  @IsOptional() @IsIn(['true', 'false']) mine?: string;
}

export class TrendQuery {
  @IsUUID() labTestId: string;
  @IsOptional() @IsUUID() patientId?: string;
}
