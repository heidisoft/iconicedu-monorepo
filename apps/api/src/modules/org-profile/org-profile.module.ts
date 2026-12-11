import { Module } from '@nestjs/common';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { OrgProfileController } from './org-profile.controller';
import { OrgProfileService } from './org-profile.service';

@Module({
  imports: [AuthModule],
  controllers: [OrgProfileController],
  providers: [OrgProfileService],
})
export class OrgProfileModule {}
