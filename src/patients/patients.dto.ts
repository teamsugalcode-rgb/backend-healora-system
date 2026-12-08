import {
  Equals,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
} from 'class-validator';
import { HealthItemType, PrivacyRequestStatus, PrivacyRequestType, Sex } from '@prisma/client';

export class CreatePatientDto {
  @IsString() @Length(1, 80) firstName: string;
  @IsOptional() @IsString() @MaxLength(80) middleName?: string;
  @IsString() @Length(1, 80) lastName: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'birthDate must be YYYY-MM-DD' }) birthDate: string;
  @IsEnum(Sex) sex: Sex;
  @IsString() mobile: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsString() @MaxLength(300) address?: string;
  @IsOptional() @IsString() @MaxLength(120) emergencyContactName?: string;
  @IsOptional() @IsString() @MaxLength(30) emergencyContactPhone?: string;
  @IsOptional() @IsString() @MaxLength(60) emergencyContactRelation?: string;
  /** Staff confirm the patient signed the consent form (FR-2.3). */
  @IsBoolean() @Equals(true, { message: 'Patient consent to data processing is required' }) consent: boolean;
}

export class UpdatePatientDto {
  @IsOptional() @IsString() @Length(1, 80) firstName?: string;
  @IsOptional() @IsString() @MaxLength(80) middleName?: string;
  @IsOptional() @IsString() @Length(1, 80) lastName?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) birthDate?: string;
  @IsOptional() @IsEnum(Sex) sex?: Sex;
  @IsOptional() @IsString() mobile?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsString() @MaxLength(300) address?: string;
  @IsOptional() @IsString() @MaxLength(120) emergencyContactName?: string;
  @IsOptional() @IsString() @MaxLength(30) emergencyContactPhone?: string;
  @IsOptional() @IsString() @MaxLength(60) emergencyContactRelation?: string;
}

/** What a patient may change on their own profile (FR-2.1). */
export class UpdateMyProfileDto {
  @IsOptional() @IsString() @MaxLength(300) address?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsString() mobile?: string;
  @IsOptional() @IsString() @MaxLength(120) emergencyContactName?: string;
  @IsOptional() @IsString() @MaxLength(30) emergencyContactPhone?: string;
  @IsOptional() @IsString() @MaxLength(60) emergencyContactRelation?: string;
}

export class CreateHealthItemDto {
  @IsEnum(HealthItemType) type: HealthItemType;
  @IsString() @Length(1, 120) name: string;
  @IsOptional() @IsString() @MaxLength(500) details?: string;
}

export class LinkAccountDto {
  /** The record created by self-registration, to merge into this existing clinic record. */
  @IsUUID() accountPatientId: string;
}

export class CreatePrivacyRequestDto {
  @IsEnum(PrivacyRequestType) type: PrivacyRequestType;
  @IsOptional() @IsString() @MaxLength(2000) details?: string;
}

export class UpdatePrivacyRequestDto {
  @IsEnum(PrivacyRequestStatus) status: PrivacyRequestStatus;
  @IsOptional() @IsString() @MaxLength(2000) response?: string;
}
