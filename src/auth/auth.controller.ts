import { Body, Controller, Get, HttpCode, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuthUser, CurrentUser, Public } from '../common/decorators';
import { AuthService } from './auth.service';
import {
  ChangePasswordDto,
  ForgotPasswordDto,
  LoginDto,
  PreferencesDto,
  RefreshTokenDto,
  RegisterDto,
  ResendCodesDto,
  ResetPasswordDto,
  TwoFactorDto,
  VerifyAccountDto,
} from './dto';

const STRICT = { default: { ttl: 60_000, limit: 10 } };

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private auth: AuthService) {}

  @Public() @Throttle(STRICT) @Post('register')
  register(@Body() dto: RegisterDto) {
    return this.auth.register(dto);
  }

  @Public() @Throttle(STRICT) @Post('verify') @HttpCode(200)
  verify(@Body() dto: VerifyAccountDto) {
    return this.auth.verifyAccount(dto);
  }

  @Public() @Throttle(STRICT) @Post('verify/resend') @HttpCode(200)
  resend(@Body() dto: ResendCodesDto) {
    return this.auth.resendVerification(dto.userId);
  }

  @Public() @Throttle(STRICT) @Post('login') @HttpCode(200)
  login(@Body() dto: LoginDto) {
    return this.auth.login(dto);
  }

  @Public() @Throttle(STRICT) @Post('login/2fa') @HttpCode(200)
  twoFactor(@Body() dto: TwoFactorDto) {
    return this.auth.verifyTwoFactor(dto);
  }

  @Public() @Throttle(STRICT) @Post('forgot-password') @HttpCode(200)
  forgot(@Body() dto: ForgotPasswordDto) {
    return this.auth.forgotPassword(dto.identifier);
  }

  @Public() @Throttle(STRICT) @Post('reset-password') @HttpCode(200)
  reset(@Body() dto: ResetPasswordDto) {
    return this.auth.resetPassword(dto);
  }

  @Public() @Post('refresh') @HttpCode(200)
  refresh(@Body() dto: RefreshTokenDto) {
    return this.auth.refresh(dto.refreshToken);
  }

  @ApiBearerAuth() @Post('logout') @HttpCode(200)
  logout(@CurrentUser() user: AuthUser) {
    return this.auth.logout(user.userId);
  }

  @ApiBearerAuth() @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.auth.profile(user.userId);
  }

  @ApiBearerAuth() @Patch('me/preferences')
  preferences(@CurrentUser() user: AuthUser, @Body() dto: PreferencesDto) {
    return this.auth.updatePreferences(user.userId, dto);
  }

  @ApiBearerAuth() @Post('change-password') @HttpCode(200)
  changePassword(@CurrentUser() user: AuthUser, @Body() dto: ChangePasswordDto) {
    return this.auth.changePassword(user.userId, dto);
  }
}
