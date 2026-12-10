import { Module } from '@nestjs/common';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { OrgAccessController, OrgRolesController } from './org-roles.controller';
import { OrgRolesService } from './org-roles.service';

@Module({
  imports: [AuthModule],
  controllers: [OrgAccessController, OrgRolesController],
  providers: [OrgRolesService],
})
export class OrgRolesModule {}
