import { Type } from 'class-transformer';
import {
  IsEmail,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Role, UserStatus } from '@prisma/client';
import { PageQuery } from '../common/pagination';
import { PASSWORD_MESSAGE, PASSWORD_RULE } from '../auth/dto';

export class DoctorProfileDto {
  @IsString() @Length(2, 80) specialty: string;
  @IsString() @Length(2, 40) licenseNumber: string;
  @IsOptional() @IsString() @MaxLength(40) ptrNumber?: string;
  @IsOptional() @IsString() @MaxLength(40) s2Number?: string;
  @IsOptional() @IsString() @MaxLength(1000) bio?: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) consultationFee?: number;
}

export class CreateUserDto {
  @IsEnum(Role) role: Role;
  @IsString() @Length(1, 80) firstName: string;
  @IsString() @Length(1, 80) lastName: string;
  @IsEmail() email: string;
  @IsString() mobile: string;
  @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE }) password: string;
  @IsOptional() @ValidateNested() @Type(() => DoctorProfileDto) doctor?: DoctorProfileDto;
}

export class UpdateDoctorProfileDto {
  @IsOptional() @IsString() @Length(2, 80) specialty?: string;
  @IsOptional() @IsString() @Length(2, 40) licenseNumber?: string;
  @IsOptional() @IsString() @MaxLength(40) ptrNumber?: string;
  @IsOptional() @IsString() @MaxLength(40) s2Number?: string;
  @IsOptional() @IsString() @MaxLength(1000) bio?: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) consultationFee?: number;
}

export class UpdateUserDto {
  @IsOptional() @IsString() @Length(1, 80) firstName?: string;
  @IsOptional() @IsString() @Length(1, 80) lastName?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsString() mobile?: string;
  @IsOptional() @ValidateNested() @Type(() => UpdateDoctorProfileDto) doctor?: UpdateDoctorProfileDto;
}

export class AdminResetPasswordDto {
  @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE }) password: string;
}

export class UserQuery extends PageQuery {
  @IsOptional() @IsEnum(Role) role?: Role;
  @IsOptional() @IsEnum(UserStatus) status?: UserStatus;
}
