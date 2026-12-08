import { Equals, IsBoolean, IsEmail, IsEnum, IsOptional, IsString, IsUUID, Length, Matches, MaxLength } from 'class-validator';
import { Sex } from '@prisma/client';

export const PASSWORD_RULE = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,72}$/;
export const PASSWORD_MESSAGE = 'Password must be 8–72 characters with an uppercase letter, a lowercase letter, and a number';

export class RegisterDto {
  @IsString() @Length(1, 80) firstName: string;
  @IsOptional() @IsString() @MaxLength(80) middleName?: string;
  @IsString() @Length(1, 80) lastName: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'birthDate must be YYYY-MM-DD' }) birthDate: string;
  @IsEnum(Sex) sex: Sex;
  @IsString() mobile: string;
  @IsEmail() email: string;
  @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE }) password: string;
  @IsOptional() @IsString() @MaxLength(300) address?: string;
  /** Consent to data processing under RA 10173 (FR-2.3). */
  @IsBoolean() @Equals(true, { message: 'You must consent to data processing to register' }) consent: boolean;
}

export class VerifyAccountDto {
  @IsUUID() userId: string;
  @Matches(/^\d{6}$/) emailCode: string;
  @Matches(/^\d{6}$/) mobileCode: string;
}

export class ResendCodesDto {
  @IsUUID() userId: string;
}

export class LoginDto {
  /** Email or mobile number */
  @IsString() @Length(3, 120) identifier: string;
  @IsString() @Length(1, 100) password: string;
}

export class TwoFactorDto {
  @IsString() challengeToken: string;
  @Matches(/^\d{6}$/) code: string;
}

export class ForgotPasswordDto {
  @IsString() @Length(3, 120) identifier: string;
}

export class ResetPasswordDto {
  @IsString() @Length(3, 120) identifier: string;
  @Matches(/^\d{6}$/) code: string;
  @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE }) newPassword: string;
}

export class RefreshTokenDto {
  @IsString() refreshToken: string;
}

export class ChangePasswordDto {
  @IsString() currentPassword: string;
  @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE }) newPassword: string;
}

export class PreferencesDto {
  @IsOptional() @IsBoolean() notifyEmail?: boolean;
  @IsOptional() @IsBoolean() notifySms?: boolean;
  @IsOptional() @IsBoolean() twoFactorEnabled?: boolean;
}
