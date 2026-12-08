import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { IsOptional, Matches } from 'class-validator';
import { AuthUser, CurrentUser, Roles } from '../common/decorators';
import { ReportsService } from './reports.service';

class RangeQuery {
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) from?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) to?: string;
}

@ApiTags('Reports')
@ApiBearerAuth()
@Controller()
export class ReportsController {
  constructor(private reports: ReportsService) {}

  @Roles(Role.ADMIN) @Get('reports/summary')
  summary(@Query() query: RangeQuery, @CurrentUser() user: AuthUser) {
    return this.reports.summary(query.from, query.to, user);
  }

  @Get('dashboard')
  dashboard(@CurrentUser() user: AuthUser) {
    return this.reports.dashboard(user);
  }
}
