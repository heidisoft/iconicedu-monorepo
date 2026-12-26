import { Module } from '@nestjs/common';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { OrgMemberPoliciesController } from './org-governance.controller';
import { OrgGovernanceService } from './org-governance.service';

@Module({
  imports: [AuthModule],
  controllers: [OrgMemberPoliciesController],
  providers: [OrgGovernanceService],
})
export class OrgGovernanceModule {}
