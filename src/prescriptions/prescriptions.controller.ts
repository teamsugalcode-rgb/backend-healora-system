import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Role } from '@prisma/client';
import { AuthUser, CurrentUser, Public, Roles } from '../common/decorators';
import { PrescriptionsService } from './prescriptions.service';
import { CreatePrescriptionDto, PrescriptionQuery, UpdatePrescriptionStatusDto } from './prescriptions.dto';

@ApiTags('Prescriptions')
@Controller()
export class PrescriptionsController {
  constructor(private prescriptions: PrescriptionsService) {}

  @ApiBearerAuth() @Roles(Role.DOCTOR) @Post('prescriptions')
  create(@Body() dto: CreatePrescriptionDto, @CurrentUser() user: AuthUser) {
    return this.prescriptions.create(dto, user);
  }

  @ApiBearerAuth() @Roles(Role.PATIENT, Role.DOCTOR, Role.NURSE) @Get('prescriptions')
  list(@Query() query: PrescriptionQuery, @CurrentUser() user: AuthUser) {
    return this.prescriptions.list(query, user);
  }

  @ApiBearerAuth() @Roles(Role.PATIENT, Role.DOCTOR, Role.NURSE) @Get('prescriptions/:id')
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.prescriptions.get(id, user);
  }

  @ApiBearerAuth() @Roles(Role.PATIENT, Role.DOCTOR) @Post('prescriptions/:id/download') @HttpCode(200)
  download(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.prescriptions.recordDownload(id, user);
  }

  @ApiBearerAuth() @Roles(Role.DOCTOR) @Patch('prescriptions/:id/status')
  updateStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePrescriptionStatusDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.prescriptions.updateStatus(id, dto, user);
  }

  @Public() @Throttle({ default: { ttl: 60_000, limit: 20 } }) @Get('verify/prescriptions/:code')
  verify(@Param('code') code: string) {
    return this.prescriptions.verify(code);
  }
}
