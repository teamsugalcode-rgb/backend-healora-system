import { Type } from 'class-transformer';
import { IsInt, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class UpdateVisitDto {
  @IsOptional() @IsString() @MaxLength(1000) chiefComplaint?: string;
  @IsOptional() @IsString() @MaxLength(10000) notes?: string;
  @IsOptional() @IsString() @MaxLength(2000) diagnosis?: string;
  @IsOptional() @IsString() @MaxLength(5000) treatmentPlan?: string;
  @IsOptional() @IsString() @MaxLength(5000) internalNotes?: string;
  /** Required when editing a finalized visit (FR-5.4). */
  @IsOptional() @IsString() @MaxLength(500) amendmentReason?: string;
}

export class RecordVitalsDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(40) @Max(300) bpSystolic?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(20) @Max(200) bpDiastolic?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(30) @Max(45) temperatureC?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(20) @Max(250) pulseRate?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(4) @Max(80) respiratoryRate?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0.5) @Max(400) weightKg?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(30) @Max(250) heightCm?: number;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
}
