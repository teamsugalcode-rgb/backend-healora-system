import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export class ScheduleDayDto {
  @IsInt() @Min(0) @Max(6) dayOfWeek: number;
  @Matches(TIME, { message: 'startTime must be HH:mm' }) startTime: string;
  @Matches(TIME, { message: 'endTime must be HH:mm' }) endTime: string;
  @IsInt() @Min(5) @Max(240) slotMinutes: number;
  @IsOptional() @Matches(TIME) breakStart?: string | null;
  @IsOptional() @Matches(TIME) breakEnd?: string | null;
  @IsBoolean() isActive: boolean;
}

export class UpdateScheduleDto {
  @IsArray() @ArrayMaxSize(7) @ValidateNested({ each: true }) @Type(() => ScheduleDayDto) days: ScheduleDayDto[];
}

export class BlockDateDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date must be YYYY-MM-DD' }) date: string;
  @IsOptional() @IsString() @MaxLength(200) reason?: string;
}

export class AvailabilityQuery {
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) from?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(31) days?: number;
}

export class DoctorQuery {
  @IsOptional() @IsString() search?: string;
  @IsOptional() @IsString() specialty?: string;
}

export class UpdateMyDoctorProfileDto {
  @IsOptional() @IsString() @MaxLength(1000) bio?: string;
  /** PNG/JPEG data URL of the doctor's signature (FR-6.9). Empty string removes it. */
  @IsOptional()
  @IsString()
  @MaxLength(400_000)
  @Matches(/^(data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+)?$/, { message: 'Signature must be a PNG or JPEG image' })
  signatureData?: string;
}
