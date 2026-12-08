import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { OtpPurpose, Role, User, UserStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { MailService } from '../notifications/mail.service';
import { SmsService } from '../notifications/sms.service';
import { patientCode } from '../common/codes';
import { dateOnly } from '../common/time';
import { maskEmail, maskMobile, normalizeMobile } from '../common/phone';
import { OtpService } from './otp.service';
import {
  ChangePasswordDto,
  LoginDto,
  PreferencesDto,
  RegisterDto,
  ResetPasswordDto,
  TwoFactorDto,
  VerifyAccountDto,
} from './dto';

const CONSENT_VERSION = '1.0';
const BCRYPT_ROUNDS = 12;

@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService,
    private jwt: JwtService,
    private config: ConfigService,
    private otp: OtpService,
    private audit: AuditService,
    private mail: MailService,
    private sms: SmsService,
  ) {}

  // ---------------------------------------------------------------
  // Registration and verification (FR-1.1 – FR-1.2, FR-2.3)
  // ---------------------------------------------------------------

  async register(dto: RegisterDto) {
    const email = dto.email.trim().toLowerCase();
    const mobile = normalizeMobile(dto.mobile);
    if (!mobile) throw new BadRequestException('Enter a valid Philippine mobile number, e.g. 09171234567');

    const birth = dateOnly(dto.birthDate);
    if (Number.isNaN(birth.getTime()) || birth > new Date()) throw new BadRequestException('Enter a valid birthdate');

    const existing = await this.prisma.user.findFirst({ where: { OR: [{ email }, { mobile }] } });
    if (existing) {
      if (existing.status === UserStatus.PENDING_VERIFICATION) {
        throw new ConflictException({
          message: 'An account with this email or mobile is waiting for verification',
          code: 'VERIFICATION_REQUIRED',
          userId: existing.id,
        });
      }
      throw new ConflictException('An account with this email or mobile number already exists');
    }

    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);
    const seq = await this.prisma.nextSequence('patient');

    const user = await this.prisma.user.create({
      data: {
        role: Role.PATIENT,
        email,
        mobile,
        passwordHash,
        firstName: dto.firstName.trim(),
        lastName: dto.lastName.trim(),
        status: UserStatus.PENDING_VERIFICATION,
        patient: {
          create: {
            patientCode: patientCode(seq),
            firstName: dto.firstName.trim(),
            middleName: dto.middleName?.trim() || null,
            lastName: dto.lastName.trim(),
            birthDate: birth,
            sex: dto.sex,
            mobile,
            email,
            address: dto.address?.trim() || null,
            consentGivenAt: new Date(),
            consentVersion: CONSENT_VERSION,
          },
        },
      },
      include: { patient: true },
    });

    await this.audit.log({
      userId: user.id,
      action: 'CREATE',
      entity: 'Patient',
      entityId: user.patient!.id,
      patientId: user.patient!.id,
      details: { source: 'self-registration', consentVersion: CONSENT_VERSION },
    });

    await this.sendVerificationCodes(user);
    return {
      userId: user.id,
      emailHint: maskEmail(email),
      mobileHint: maskMobile(mobile),
      message: 'We sent a 6-digit code to your email and another to your mobile number.',
    };
  }

  async resendVerification(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.status !== UserStatus.PENDING_VERIFICATION) {
      throw new BadRequestException('This account does not need verification');
    }
    await this.sendVerificationCodes(user);
    return { emailHint: maskEmail(user.email), mobileHint: maskMobile(user.mobile) };
  }

  async verifyAccount(dto: VerifyAccountDto) {
    const user = await this.prisma.user.findUnique({ where: { id: dto.userId } });
    if (!user || user.status !== UserStatus.PENDING_VERIFICATION) {
      throw new BadRequestException('This account does not need verification');
    }
    // Check both before consuming either, so a typo in one does not burn the other.
    const emailOtp = await this.otp.check(user.id, OtpPurpose.VERIFY_EMAIL, dto.emailCode);
    const mobileOtp = await this.otp.check(user.id, OtpPurpose.VERIFY_MOBILE, dto.mobileCode);
    await this.otp.consume(emailOtp);
    await this.otp.consume(mobileOtp);

    const now = new Date();
    await this.prisma.user.update({
      where: { id: user.id },
      data: { status: UserStatus.ACTIVE, emailVerifiedAt: now, mobileVerifiedAt: now },
    });
    await this.audit.log({ userId: user.id, action: 'VERIFY', entity: 'User', entityId: user.id });
    return this.issueSession(user.id);
  }

  private async sendVerificationCodes(user: User) {
    const emailCode = await this.otp.issue(user.id, OtpPurpose.VERIFY_EMAIL);
    const mobileCode = await this.otp.issue(user.id, OtpPurpose.VERIFY_MOBILE);
    await this.mail.send(
      user.email,
      'Healora: verify your email',
      `Your Healora email verification code is ${emailCode}. It expires in ${this.otp.ttlMinutes} minutes.`,
    );
    await this.sms.send(user.mobile, `Your Healora mobile verification code is ${mobileCode}. Do not share it.`);
  }

  // ---------------------------------------------------------------
  // Login, lockout, and two-factor (FR-1.3, FR-1.6)
  // ---------------------------------------------------------------

  private async findByIdentifier(identifier: string) {
    const value = identifier.trim().toLowerCase();
    const mobile = normalizeMobile(value);
    return this.prisma.user.findFirst({
      where: { OR: [{ email: value }, ...(mobile ? [{ mobile }] : [])] },
    });
  }

  private requiresTwoFactor(user: User) {
    const enforced = this.config.get<boolean>('security.twoFactorEnforced');
    return user.twoFactorEnabled || (enforced && (user.role === Role.DOCTOR || user.role === Role.ADMIN));
  }

  async login(dto: LoginDto) {
    const user = await this.findByIdentifier(dto.identifier);
    if (!user) {
      await this.audit.log({ action: 'LOGIN_FAILED', entity: 'User', details: { identifier: dto.identifier } });
      throw new UnauthorizedException('Invalid email/mobile or password');
    }
    if (user.status === UserStatus.INACTIVE) {
      throw new UnauthorizedException('This account has been deactivated. Please contact the clinic.');
    }
    if (user.status === UserStatus.LOCKED) {
      throw new ForbiddenException({
        message: 'Your account is locked after too many failed attempts. Reset your password to unlock it.',
        code: 'ACCOUNT_LOCKED',
      });
    }

    const valid = await bcrypt.compare(dto.password, user.passwordHash);
    if (!valid) {
      const max = this.config.get<number>('security.loginMaxAttempts')!;
      const attempts = user.failedLoginAttempts + 1;
      const lock = attempts >= max;
      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: attempts,
          ...(lock ? { status: UserStatus.LOCKED, lockedAt: new Date() } : {}),
        },
      });
      await this.audit.log({
        userId: user.id,
        action: lock ? 'ACCOUNT_LOCKED' : 'LOGIN_FAILED',
        entity: 'User',
        entityId: user.id,
        details: { attempts },
      });
      if (lock) {
        throw new ForbiddenException({
          message: 'Your account is now locked after too many failed attempts. Reset your password to unlock it.',
          code: 'ACCOUNT_LOCKED',
        });
      }
      throw new UnauthorizedException({
        message: `Invalid email/mobile or password. ${max - attempts} attempt(s) left before your account locks.`,
        attemptsLeft: max - attempts,
      });
    }

    if (user.failedLoginAttempts > 0) {
      await this.prisma.user.update({ where: { id: user.id }, data: { failedLoginAttempts: 0 } });
    }

    if (user.status === UserStatus.PENDING_VERIFICATION) {
      await this.sendVerificationCodes(user);
      throw new ForbiddenException({
        message: 'Please verify your email and mobile number first. We sent you new codes.',
        code: 'VERIFICATION_REQUIRED',
        userId: user.id,
      });
    }

    if (this.requiresTwoFactor(user)) {
      const code = await this.otp.issue(user.id, OtpPurpose.LOGIN_2FA);
      await this.mail.send(user.email, 'Healora: sign-in code', `Your Healora sign-in code is ${code}.`);
      await this.sms.send(user.mobile, `Your Healora sign-in code is ${code}. Do not share it.`);
      const challengeToken = await this.jwt.signAsync(
        { sub: user.id, purpose: '2fa' },
        { secret: this.challengeSecret(), expiresIn: '10m' },
      );
      return {
        twoFactorRequired: true,
        challengeToken,
        emailHint: maskEmail(user.email),
        mobileHint: maskMobile(user.mobile),
      };
    }

    return this.issueSession(user.id);
  }

  async verifyTwoFactor(dto: TwoFactorDto) {
    let payload: { sub: string; purpose: string };
    try {
      payload = await this.jwt.verifyAsync(dto.challengeToken, { secret: this.challengeSecret() });
    } catch {
      throw new UnauthorizedException('Your sign-in session expired. Please log in again.');
    }
    if (payload.purpose !== '2fa') throw new UnauthorizedException('Invalid sign-in session');
    await this.otp.verify(payload.sub, OtpPurpose.LOGIN_2FA, dto.code);
    return this.issueSession(payload.sub);
  }

  private challengeSecret() {
    return `${this.config.get<string>('jwt.accessSecret')}:2fa`;
  }

  // ---------------------------------------------------------------
  // Password reset (FR-1.4) — also unlocks a locked account
  // ---------------------------------------------------------------

  async forgotPassword(identifier: string) {
    const user = await this.findByIdentifier(identifier);
    if (user && user.status !== UserStatus.INACTIVE) {
      const code = await this.otp.issue(user.id, OtpPurpose.PASSWORD_RESET);
      await this.mail.send(user.email, 'Healora: password reset', `Your Healora password reset code is ${code}.`);
      await this.sms.send(user.mobile, `Your Healora password reset code is ${code}. Do not share it.`);
    }
    // Same response either way so the endpoint cannot be used to discover accounts.
    return { message: 'If an account matches, we sent a reset code to its verified email and mobile number.' };
  }

  async resetPassword(dto: ResetPasswordDto) {
    const user = await this.findByIdentifier(dto.identifier);
    if (!user || user.status === UserStatus.INACTIVE) throw new BadRequestException('The code is incorrect');
    await this.otp.verify(user.id, OtpPurpose.PASSWORD_RESET, dto.code);

    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash: await bcrypt.hash(dto.newPassword, BCRYPT_ROUNDS),
        failedLoginAttempts: 0,
        lockedAt: null,
        refreshTokenHash: null,
        status: user.status === UserStatus.LOCKED ? UserStatus.ACTIVE : user.status,
      },
    });
    await this.audit.log({ userId: user.id, action: 'PASSWORD_RESET', entity: 'User', entityId: user.id });
    return { message: 'Your password has been reset. You can now log in.' };
  }

  async changePassword(userId: string, dto: ChangePasswordDto) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await bcrypt.compare(dto.currentPassword, user.passwordHash))) {
      throw new BadRequestException('Current password is incorrect');
    }
    if (dto.currentPassword === dto.newPassword) {
      throw new BadRequestException('New password must be different from the current password');
    }
    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash: await bcrypt.hash(dto.newPassword, BCRYPT_ROUNDS) },
    });
    await this.audit.log({ userId, action: 'PASSWORD_CHANGE', entity: 'User', entityId: userId });
    return this.issueSession(userId); // rotates the refresh token, ending other sessions
  }

  // ---------------------------------------------------------------
  // Sessions (NFR-1.4 inactivity timeout)
  // ---------------------------------------------------------------

  sessionTimeoutMinutes(role: Role) {
    return role === Role.PATIENT
      ? this.config.get<number>('security.sessionTimeoutPatientMin')!
      : this.config.get<number>('security.sessionTimeoutStaffMin')!;
  }

  private async issueSession(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const payload = { sub: user.id, role: user.role };
    const [accessToken, refreshToken] = await Promise.all([
      this.jwt.signAsync(payload, {
        secret: this.config.get<string>('jwt.accessSecret'),
        expiresIn: this.config.get<string>('jwt.accessExpiresIn'),
      }),
      this.jwt.signAsync(payload, {
        secret: this.config.get<string>('jwt.refreshSecret'),
        expiresIn: this.config.get<string>('jwt.refreshExpiresIn'),
      }),
    ]);
    const now = new Date();
    await this.prisma.user.update({
      where: { id: user.id },
      data: { refreshTokenHash: await bcrypt.hash(refreshToken, 10), lastLoginAt: now, lastActivityAt: now },
    });
    await this.audit.log({ userId: user.id, action: 'LOGIN', entity: 'User', entityId: user.id });
    return { accessToken, refreshToken, user: await this.profile(user.id) };
  }

  async refresh(refreshToken: string) {
    let payload: { sub: string };
    try {
      payload = await this.jwt.verifyAsync(refreshToken, { secret: this.config.get<string>('jwt.refreshSecret') });
    } catch {
      throw new UnauthorizedException('Your session has ended. Please log in again.');
    }
    const user = await this.prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user || user.status !== UserStatus.ACTIVE || !user.refreshTokenHash) {
      throw new UnauthorizedException('Your session has ended. Please log in again.');
    }
    if (!(await bcrypt.compare(refreshToken, user.refreshTokenHash))) {
      throw new UnauthorizedException('Your session has ended. Please log in again.');
    }
    const idleMs = Date.now() - (user.lastActivityAt?.getTime() ?? 0);
    if (idleMs > this.sessionTimeoutMinutes(user.role) * 60_000) {
      await this.prisma.user.update({ where: { id: user.id }, data: { refreshTokenHash: null } });
      throw new UnauthorizedException('You were logged out after a period of inactivity.');
    }

    const tokenPayload = { sub: user.id, role: user.role };
    const [accessToken, newRefresh] = await Promise.all([
      this.jwt.signAsync(tokenPayload, {
        secret: this.config.get<string>('jwt.accessSecret'),
        expiresIn: this.config.get<string>('jwt.accessExpiresIn'),
      }),
      this.jwt.signAsync(tokenPayload, {
        secret: this.config.get<string>('jwt.refreshSecret'),
        expiresIn: this.config.get<string>('jwt.refreshExpiresIn'),
      }),
    ]);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { refreshTokenHash: await bcrypt.hash(newRefresh, 10) },
    });
    return { accessToken, refreshToken: newRefresh };
  }

  async logout(userId: string) {
    await this.prisma.user.update({ where: { id: userId }, data: { refreshTokenHash: null } });
    await this.audit.log({ userId, action: 'LOGOUT', entity: 'User', entityId: userId });
    return { success: true };
  }

  async profile(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: { patient: { select: { id: true, patientCode: true } }, doctor: { select: { id: true, specialty: true } } },
    });
    return {
      id: user.id,
      role: user.role,
      email: user.email,
      mobile: user.mobile,
      firstName: user.firstName,
      lastName: user.lastName,
      patientId: user.patient?.id ?? null,
      patientCode: user.patient?.patientCode ?? null,
      doctorId: user.doctor?.id ?? null,
      specialty: user.doctor?.specialty ?? null,
      twoFactorEnabled: user.twoFactorEnabled,
      twoFactorRequired: this.requiresTwoFactor({ ...user, twoFactorEnabled: false }),
      notifyEmail: user.notifyEmail,
      notifySms: user.notifySms,
      sessionTimeoutMinutes: this.sessionTimeoutMinutes(user.role),
    };
  }

  async updatePreferences(userId: string, dto: PreferencesDto) {
    await this.prisma.user.update({ where: { id: userId }, data: dto });
    await this.audit.log({ userId, action: 'UPDATE', entity: 'UserPreferences', entityId: userId, details: { ...dto } });
    return this.profile(userId);
  }
}
