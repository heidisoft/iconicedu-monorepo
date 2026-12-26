import { WorkspaceEntryService } from '@iconicedu/api/modules/accounts/workspace-entry.service';
import { Module } from '@nestjs/common';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { AccountsController } from '@iconicedu/api/modules/accounts/accounts.controller';
import { AccountsService } from '@iconicedu/api/modules/accounts/accounts.service';
import { ProfileSelfServiceService } from '@iconicedu/api/modules/profiles/profile-self-service.service';

@Module({
  imports: [AuthModule],
  controllers: [AccountsController],
  providers: [AccountsService, ProfileSelfServiceService, WorkspaceEntryService],
})
export class AccountsModule {}
