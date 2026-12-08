import { Module } from '@nestjs/common';
import { LabController } from './lab.controller';
import { LabService } from './lab.service';
import { LabFilesService } from './lab-files.service';

@Module({
  controllers: [LabController],
  providers: [LabService, LabFilesService],
})
export class LabModule {}
