import { Module } from '@nestjs/common';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { StaffTeamsController } from './staff-teams.controller';
import { StaffTeamsService } from './staff-teams.service';

@Module({
  imports: [AuthModule],
  controllers: [StaffTeamsController],
  providers: [StaffTeamsService],
})
export class StaffTeamsModule {}
