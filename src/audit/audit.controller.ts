import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { IsOptional, IsString } from 'class-validator';
import { Roles } from '../common/decorators';
import { PageQuery } from '../common/pagination';
import { AuditService } from './audit.service';

class AuditQuery extends PageQuery {
  @IsOptional() @IsString() userId?: string;
  @IsOptional() @IsString() patientId?: string;
  @IsOptional() @IsString() entity?: string;
  @IsOptional() @IsString() action?: string;
  @IsOptional() @IsString() from?: string;
  @IsOptional() @IsString() to?: string;
}

@ApiTags('Audit log')
@ApiBearerAuth()
@Controller('audit-logs')
@Roles(Role.ADMIN)
export class AuditController {
  constructor(private audit: AuditService) {}

  @Get()
  list(@Query() query: AuditQuery) {
    return this.audit.list(query);
  }
}
