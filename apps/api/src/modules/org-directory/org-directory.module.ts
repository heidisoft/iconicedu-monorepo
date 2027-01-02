import { Module } from '@nestjs/common';
import { OrgDirectoryController } from './org-directory.controller';
import { OrgDirectoryService } from './org-directory.service';

@Module({
  controllers: [OrgDirectoryController],
  providers: [OrgDirectoryService],
})
export class OrgDirectoryModule {}
