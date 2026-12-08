import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Response } from 'express';
import { AuthUser, CurrentUser, Roles } from '../common/decorators';
import { AppointmentsService } from './appointments.service';
import { AppointmentQuery, CancelDto, CreateAppointmentDto, QueueQuery, RescheduleDto } from './appointments.dto';

@ApiTags('Appointments')
@ApiBearerAuth()
@Controller('appointments')
export class AppointmentsController {
  constructor(private appointments: AppointmentsService) {}

  @Roles(Role.PATIENT, Role.RECEPTIONIST) @Post()
  create(@Body() dto: CreateAppointmentDto, @CurrentUser() user: AuthUser) {
    return this.appointments.create(dto, user);
  }

  @Roles(Role.PATIENT, Role.DOCTOR, Role.RECEPTIONIST, Role.NURSE, Role.ADMIN) @Get()
  list(@Query() query: AppointmentQuery, @CurrentUser() user: AuthUser) {
    return this.appointments.list(query, user);
  }

  @Roles(Role.DOCTOR, Role.RECEPTIONIST, Role.NURSE) @Get('queue')
  queue(@Query() query: QueueQuery, @CurrentUser() user: AuthUser) {
    return this.appointments.queue(query, user);
  }

  @Roles(Role.PATIENT, Role.DOCTOR, Role.RECEPTIONIST, Role.NURSE) @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.appointments.get(id, user);
  }

  @Roles(Role.PATIENT, Role.RECEPTIONIST) @Get(':id/ics')
  async ics(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser, @Res() res: Response) {
    const file = await this.appointments.ics(id, user);
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.send(file.content);
  }

  @Roles(Role.PATIENT, Role.RECEPTIONIST) @Patch(':id/reschedule')
  reschedule(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RescheduleDto, @CurrentUser() user: AuthUser) {
    return this.appointments.reschedule(id, dto.startAt, user);
  }

  @Roles(Role.PATIENT, Role.RECEPTIONIST, Role.DOCTOR) @Patch(':id/cancel')
  cancel(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelDto, @CurrentUser() user: AuthUser) {
    return this.appointments.cancel(id, dto.reason, user);
  }

  @Roles(Role.RECEPTIONIST) @Patch(':id/confirm')
  confirm(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.appointments.confirm(id, user);
  }

  @Roles(Role.RECEPTIONIST) @Patch(':id/check-in')
  checkIn(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.appointments.checkIn(id, user);
  }

  @Roles(Role.RECEPTIONIST, Role.DOCTOR) @Patch(':id/no-show')
  noShow(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.appointments.markNoShow(id, user);
  }
}
