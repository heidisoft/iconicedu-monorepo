import { PersonasService } from '@iconicedu/api/modules/accounts/personas.service';
import { SignInService } from '@iconicedu/api/modules/accounts/sign-in.service';
import { MyAccountsService } from '@iconicedu/api/modules/accounts/my-accounts.service';
import { ProfileViewsService } from '@iconicedu/api/modules/profiles/profile-views.service';
import { SidebarUserService } from '@iconicedu/api/modules/accounts/sidebar-user.service';
import { NotificationPreferencesModule } from '@iconicedu/api/modules/notification-preferences/notification-preferences.module';
import { WorkspaceEntryService } from '@iconicedu/api/modules/accounts/workspace-entry.service';
import { Module } from '@nestjs/common';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { AccountsController } from '@iconicedu/api/modules/accounts/accounts.controller';
import { AccountsService } from '@iconicedu/api/modules/accounts/accounts.service';
import { ProfileSelfServiceService } from '@iconicedu/api/modules/profiles/profile-self-service.service';

@Module({
  imports: [AuthModule, NotificationPreferencesModule],
  controllers: [AccountsController],
  providers: [
    AccountsService,
    ProfileSelfServiceService,
    WorkspaceEntryService,
    SidebarUserService,
    ProfileViewsService,
    MyAccountsService,
    PersonasService,
    SignInService,
  ],
})
export class AccountsModule {}
