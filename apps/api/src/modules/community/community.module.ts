import { Module } from '@nestjs/common';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { CommunityController, CommunityPagesController } from './community.controller';
import { CommunityService } from './community.service';

@Module({
  imports: [AuthModule],
  controllers: [CommunityController, CommunityPagesController],
  providers: [CommunityService],
})
export class CommunityModule {}
