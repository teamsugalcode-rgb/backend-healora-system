import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthUser, CurrentUser, Roles } from '../common/decorators';
import { VisitsService } from './visits.service';
import { RecordVitalsDto, UpdateVisitDto } from './visits.dto';

@ApiTags('Visits')
@ApiBearerAuth()
@Controller()
@Roles(Role.DOCTOR, Role.NURSE)
export class VisitsController {
  constructor(private visits: VisitsService) {}

  @Post('appointments/:id/visit')
  start(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.visits.startFromAppointment(id, user);
  }

  @Get('visits/:id')
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.visits.get(id, user);
  }

  @Patch('visits/:id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateVisitDto, @CurrentUser() user: AuthUser) {
    return this.visits.update(id, dto, user);
  }

  @Post('visits/:id/vitals')
  vitals(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RecordVitalsDto, @CurrentUser() user: AuthUser) {
    return this.visits.recordVitals(id, dto, user);
  }

  @Roles(Role.DOCTOR) @Post('visits/:id/finalize')
  finalize(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.visits.finalize(id, user);
  }
}
