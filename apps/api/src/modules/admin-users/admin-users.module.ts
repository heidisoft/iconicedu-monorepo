import { Module } from '@nestjs/common';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { NotificationPreferencesModule } from '@iconicedu/api/modules/notification-preferences/notification-preferences.module';
import { AdminUsersController } from './admin-users.controller';
import { AdminUsersService } from './admin-users.service';
import { AdminUserDirectoryService } from './admin-user-directory.service';
import { AdminUserLifecycleService } from './admin-user-lifecycle.service';
import { AdminFamiliesService } from './admin-families.service';
import { AdminFamilyPeopleService } from './admin-family-people.service';
import { AdminParticipantsService } from './admin-participants.service';

@Module({
  imports: [AuthModule, NotificationPreferencesModule],
  controllers: [AdminUsersController],
  providers: [
    AdminUsersService,
    AdminUserDirectoryService,
    AdminUserLifecycleService,
    AdminFamiliesService,
    AdminFamilyPeopleService,
    AdminParticipantsService,
  ],
})
export class AdminUsersModule {}
