import { Module } from '@nestjs/common';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { OrgAddOnsController } from './org-add-ons.controller';
import { OrgAddOnsService } from './org-add-ons.service';

@Module({
  imports: [AuthModule],
  controllers: [OrgAddOnsController],
  providers: [OrgAddOnsService],
})
export class OrgAddOnsModule {}
