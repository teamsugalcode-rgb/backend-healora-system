import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Response } from 'express';
import { AuthUser, CurrentUser, Roles } from '../common/decorators';
import { LabService } from './lab.service';
import {
  CreateLabOrderDto,
  EnterResultsDto,
  LabOrderQuery,
  ReleaseResultDto,
  TrendQuery,
  UpdateLabStatusDto,
  UpsertLabTestDto,
} from './lab.dto';

const MAX_UPLOAD_BYTES = (Number(process.env.UPLOAD_MAX_MB) || 10) * 1024 * 1024;

@ApiTags('Laboratory')
@ApiBearerAuth()
@Controller()
export class LabController {
  constructor(private lab: LabService) {}

  // ---- catalog ----

  @Roles(Role.DOCTOR, Role.LAB_STAFF, Role.NURSE, Role.ADMIN, Role.PATIENT) @Get('lab-tests')
  tests(@Query('includeInactive') includeInactive: string | undefined, @CurrentUser() user: AuthUser) {
    return this.lab.listTests(includeInactive === 'true' && user.role === Role.ADMIN);
  }

  @Roles(Role.ADMIN) @Post('lab-tests')
  createTest(@Body() dto: UpsertLabTestDto, @CurrentUser() user: AuthUser) {
    return this.lab.createTest(dto, user);
  }

  @Roles(Role.ADMIN) @Put('lab-tests/:id')
  updateTest(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpsertLabTestDto, @CurrentUser() user: AuthUser) {
    return this.lab.updateTest(id, dto, user);
  }

  // ---- orders ----

  @Roles(Role.DOCTOR) @Post('lab-orders')
  order(@Body() dto: CreateLabOrderDto, @CurrentUser() user: AuthUser) {
    return this.lab.createOrders(dto, user);
  }

  @Roles(Role.PATIENT, Role.DOCTOR, Role.LAB_STAFF, Role.NURSE) @Get('lab-orders')
  list(@Query() query: LabOrderQuery, @CurrentUser() user: AuthUser) {
    return this.lab.list(query, user);
  }

  @Roles(Role.PATIENT, Role.DOCTOR, Role.NURSE) @Get('lab-orders/trends')
  trends(@Query() query: TrendQuery, @CurrentUser() user: AuthUser) {
    return this.lab.trends(query.labTestId, query.patientId, user);
  }

  @Roles(Role.PATIENT, Role.DOCTOR, Role.LAB_STAFF, Role.NURSE) @Get('lab-orders/:id')
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.lab.get(id, user);
  }

  @Roles(Role.LAB_STAFF, Role.DOCTOR) @Patch('lab-orders/:id/status')
  status(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateLabStatusDto, @CurrentUser() user: AuthUser) {
    return this.lab.updateStatus(id, dto.status, user);
  }

  @Roles(Role.LAB_STAFF) @Put('lab-orders/:id/results')
  results(@Param('id', ParseUUIDPipe) id: string, @Body() dto: EnterResultsDto, @CurrentUser() user: AuthUser) {
    return this.lab.enterResults(id, dto, user);
  }

  @Roles(Role.LAB_STAFF) @Post('lab-orders/:id/file')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  upload(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @CurrentUser() user: AuthUser,
  ) {
    return this.lab.uploadFile(id, file, user);
  }

  @Roles(Role.PATIENT, Role.DOCTOR, Role.LAB_STAFF, Role.NURSE) @Get('lab-orders/:id/file')
  async download(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser, @Res() res: Response) {
    const file = await this.lab.downloadFile(id, user);
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName.replace(/[^\w.\- ]/g, '_')}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(file.content);
  }

  @Roles(Role.DOCTOR) @Post('lab-orders/:id/release')
  release(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReleaseResultDto, @CurrentUser() user: AuthUser) {
    return this.lab.release(id, dto, user);
  }
}
