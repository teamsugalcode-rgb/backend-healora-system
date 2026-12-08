import { Body, Controller, Get, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { IsObject, IsOptional } from 'class-validator';
import { CurrentUser, AuthUser, Public, Roles } from '../common/decorators';
import { AuditService } from '../audit/audit.service';
import { SettingsService } from './settings.service';

class UpdateSettingsDto {
  @IsOptional() @IsObject() clinic?: Record<string, unknown>;
  @IsOptional() @IsObject() booking?: Record<string, unknown>;
  @IsOptional() @IsObject() reminders?: Record<string, unknown>;
  @IsOptional() @IsObject() prescriptions?: Record<string, unknown>;
}

@ApiTags('Settings')
@Controller('settings')
export class SettingsController {
  constructor(
    private settings: SettingsService,
    private audit: AuditService,
  ) {}

  /** Clinic profile and booking policy shown on public pages and the patient portal. */
  @Public()
  @Get('public')
  async publicSettings() {
    const all = await this.settings.getAll();
    return { clinic: all.clinic, booking: { cancellationCutoffHours: all.booking.cancellationCutoffHours } };
  }

  @ApiBearerAuth()
  @Get()
  getAll() {
    return this.settings.getAll();
  }

  @ApiBearerAuth()
  @Roles(Role.ADMIN)
  @Put()
  async update(@Body() dto: UpdateSettingsDto, @CurrentUser() user: AuthUser) {
    const result = await this.settings.update(dto);
    await this.audit.log({ userId: user.userId, action: 'UPDATE', entity: 'Settings', details: dto as any });
    return result;
  }
}
