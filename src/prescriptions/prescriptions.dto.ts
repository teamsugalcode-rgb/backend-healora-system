import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { PrescriptionStatus } from '@prisma/client';
import { PageQuery } from '../common/pagination';

export class PrescriptionItemDto {
  @IsString() @Length(2, 120) genericName: string;
  @IsOptional() @IsString() @MaxLength(120) brandName?: string;
  @IsString() @Length(1, 60) dosage: string;
  @IsString() @Length(1, 120) frequency: string;
  @IsString() @Length(1, 60) duration: string;
  @IsString() @Length(1, 40) quantity: string;
  @IsOptional() @IsString() @MaxLength(500) instructions?: string;
}

export class CreatePrescriptionDto {
  @IsUUID() visitId: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => PrescriptionItemDto)
  items: PrescriptionItemDto[];
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
  @IsOptional() @IsBoolean() isControlled?: boolean;
  /** Set after the doctor has seen and accepted the allergy warning (FR-6.2). */
  @IsOptional() @IsBoolean() acknowledgeAllergyWarning?: boolean;
}

export class UpdatePrescriptionStatusDto {
  @IsEnum(PrescriptionStatus) status: PrescriptionStatus;
  @IsOptional() @IsString() @MaxLength(300) reason?: string;
}

export class PrescriptionQuery extends PageQuery {
  @IsOptional() @IsUUID() patientId?: string;
  @IsOptional() @IsEnum(PrescriptionStatus) status?: PrescriptionStatus;
}
