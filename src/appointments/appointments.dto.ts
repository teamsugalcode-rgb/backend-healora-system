import { IsDateString, IsEnum, IsIn, IsOptional, IsString, IsUUID, Length, Matches, MaxLength } from 'class-validator';
import { AppointmentStatus, AppointmentType } from '@prisma/client';
import { PageQuery } from '../common/pagination';

export class CreateAppointmentDto {
  @IsUUID() doctorId: string;
  @IsDateString() startAt: string;
  @IsString() @Length(2, 500) reason: string;
  @IsOptional() @IsEnum(AppointmentType) type?: AppointmentType;
  /** Staff only: booking on behalf of a patient (FR-4.4). */
  @IsOptional() @IsUUID() patientId?: string;
  /** Staff only. */
  @IsOptional() @IsIn(['WALK_IN', 'PHONE']) source?: 'WALK_IN' | 'PHONE';
}

export class RescheduleDto {
  @IsDateString() startAt: string;
}

export class CancelDto {
  @IsOptional() @IsString() @MaxLength(300) reason?: string;
}

export class AppointmentQuery extends PageQuery {
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) date?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) from?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) to?: string;
  @IsOptional() @IsUUID() doctorId?: string;
  @IsOptional() @IsUUID() patientId?: string;
  @IsOptional() @IsEnum(AppointmentStatus) status?: AppointmentStatus;
  @IsOptional() @IsIn(['upcoming', 'past']) scope?: 'upcoming' | 'past';
}

export class QueueQuery {
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) date?: string;
  @IsOptional() @IsUUID() doctorId?: string;
}
