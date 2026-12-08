import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { PrivacyRequestStatus, Role } from '@prisma/client';
import { IsBooleanString, IsEnum, IsOptional } from 'class-validator';
import { AuthUser, CurrentUser, Roles } from '../common/decorators';
import { PageQuery } from '../common/pagination';
import { PatientsService } from './patients.service';
import {
  CreateHealthItemDto,
  CreatePatientDto,
  CreatePrivacyRequestDto,
  LinkAccountDto,
  UpdateMyProfileDto,
  UpdatePatientDto,
  UpdatePrivacyRequestDto,
} from './patients.dto';

const PATIENT_STAFF = [Role.RECEPTIONIST, Role.NURSE, Role.DOCTOR, Role.LAB_STAFF];

class PatientQuery extends PageQuery {
  @IsOptional() @IsBooleanString() includeInactive?: string;
}

class PrivacyQuery {
  @IsOptional() @IsEnum(PrivacyRequestStatus) status?: PrivacyRequestStatus;
}

@ApiTags('Patients')
@ApiBearerAuth()
@Controller()
export class PatientsController {
  constructor(private patients: PatientsService) {}

  // ---- patient self-service ----

  @Roles(Role.PATIENT) @Get('patients/me')
  me(@CurrentUser() user: AuthUser) {
    return this.patients.myProfile(user);
  }

  @Roles(Role.PATIENT) @Patch('patients/me')
  updateMe(@CurrentUser() user: AuthUser, @Body() dto: UpdateMyProfileDto) {
    return this.patients.updateMyProfile(dto, user);
  }

  @Roles(Role.PATIENT) @Get('patients/me/export')
  export(@CurrentUser() user: AuthUser) {
    return this.patients.exportMyData(user);
  }

  @Roles(Role.PATIENT) @Get('patients/me/privacy-requests')
  myPrivacyRequests(@CurrentUser() user: AuthUser) {
    return this.patients.myPrivacyRequests(user);
  }

  @Roles(Role.PATIENT) @Post('patients/me/privacy-requests')
  createPrivacyRequest(@CurrentUser() user: AuthUser, @Body() dto: CreatePrivacyRequestDto) {
    return this.patients.createPrivacyRequest(dto, user);
  }

  // ---- staff ----

  @Roles(...PATIENT_STAFF) @Get('patients')
  search(@Query() query: PatientQuery) {
    return this.patients.search({ ...query, includeInactive: query.includeInactive === 'true' });
  }

  @Roles(Role.RECEPTIONIST) @Post('patients')
  create(@Body() dto: CreatePatientDto, @CurrentUser() user: AuthUser) {
    return this.patients.create(dto, user);
  }

  @Roles(Role.PATIENT, ...PATIENT_STAFF) @Get('patients/:id')
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.patients.get(id, user);
  }

  @Roles(Role.RECEPTIONIST) @Patch('patients/:id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePatientDto, @CurrentUser() user: AuthUser) {
    return this.patients.update(id, dto, user);
  }

  @Roles(Role.RECEPTIONIST) @Get('patients/:id/possible-matches')
  matches(@Param('id', ParseUUIDPipe) id: string) {
    return this.patients.possibleMatches(id);
  }

  @Roles(Role.RECEPTIONIST) @Post('patients/:id/link-account')
  link(@Param('id', ParseUUIDPipe) id: string, @Body() dto: LinkAccountDto, @CurrentUser() user: AuthUser) {
    return this.patients.linkAccount(id, dto.accountPatientId, user);
  }

  @Roles(Role.DOCTOR, Role.NURSE) @Get('patients/:id/history')
  history(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.patients.history(id, user);
  }

  // ---- allergies, conditions, medications ----

  @Roles(Role.PATIENT, Role.DOCTOR, Role.NURSE) @Post('patients/:id/health-items')
  addHealthItem(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateHealthItemDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.patients.addHealthItem(id, dto, user);
  }

  @Roles(Role.DOCTOR) @Patch('health-items/:id/verify')
  verifyHealthItem(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.patients.verifyHealthItem(id, user);
  }

  @Roles(Role.PATIENT, Role.DOCTOR, Role.NURSE) @Patch('health-items/:id/deactivate')
  deactivateHealthItem(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.patients.deactivateHealthItem(id, user);
  }

  // ---- privacy requests (admin) ----

  @Roles(Role.ADMIN) @Get('privacy-requests')
  privacyRequests(@Query() query: PrivacyQuery) {
    return this.patients.listPrivacyRequests(query.status);
  }

  @Roles(Role.ADMIN) @Patch('privacy-requests/:id')
  updatePrivacyRequest(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePrivacyRequestDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.patients.updatePrivacyRequest(id, dto, user);
  }
}
