import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthUser, CurrentUser, Public, Roles } from '../common/decorators';
import { DoctorsService } from './doctors.service';
import { SchedulingService } from './scheduling.service';
import { AvailabilityQuery, BlockDateDto, DoctorQuery, UpdateMyDoctorProfileDto, UpdateScheduleDto } from './doctors.dto';

const SCHEDULE_MANAGERS = [Role.DOCTOR, Role.RECEPTIONIST, Role.ADMIN];

@ApiTags('Doctors')
@Controller('doctors')
export class DoctorsController {
  constructor(
    private doctors: DoctorsService,
    private scheduling: SchedulingService,
  ) {}

  @Public() @Get()
  list(@Query() query: DoctorQuery) {
    return this.doctors.list(query);
  }

  @Public() @Get('specialties')
  specialties() {
    return this.doctors.specialties();
  }

  @ApiBearerAuth() @Roles(Role.DOCTOR) @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.doctors.me(user);
  }

  @ApiBearerAuth() @Roles(Role.DOCTOR) @Patch('me')
  updateMe(@CurrentUser() user: AuthUser, @Body() dto: UpdateMyDoctorProfileDto) {
    return this.doctors.updateMe(dto, user);
  }

  @Public() @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.doctors.get(id);
  }

  @Public() @Get(':id/availability')
  availability(@Param('id', ParseUUIDPipe) id: string, @Query() query: AvailabilityQuery) {
    return this.scheduling.availability(id, query.from, query.days ?? 14);
  }

  @ApiBearerAuth() @Roles(...SCHEDULE_MANAGERS) @Get(':id/schedule')
  schedule(@Param('id', ParseUUIDPipe) id: string) {
    return this.doctors.schedule(id);
  }

  @ApiBearerAuth() @Roles(...SCHEDULE_MANAGERS) @Put(':id/schedule')
  updateSchedule(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateScheduleDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.doctors.updateSchedule(id, dto, user);
  }

  @ApiBearerAuth() @Roles(...SCHEDULE_MANAGERS) @Post(':id/blocked-dates')
  blockDate(@Param('id', ParseUUIDPipe) id: string, @Body() dto: BlockDateDto, @CurrentUser() user: AuthUser) {
    return this.doctors.blockDate(id, dto, user);
  }

  @ApiBearerAuth() @Roles(...SCHEDULE_MANAGERS) @Delete(':id/blocked-dates/:blockId')
  unblockDate(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('blockId', ParseUUIDPipe) blockId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.doctors.unblockDate(id, blockId, user);
  }
}
