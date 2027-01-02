import { ProfileViewsService } from './profile-views.service';
import { FamilyChildInvitesController } from './family-child-invites.controller';
import { FamilyChildInvitesService } from './family-child-invites.service';
import { FamilyInvitesController } from './family-invites.controller';
import { FamilyInvitesService } from './family-invites.service';
import { ProfileSelfServiceService } from './profile-self-service.service';
import { ProfileSettingsService } from './profile-settings.service';
import { TimezoneLocationService } from './timezone-location.service';
import { Module } from '@nestjs/common';
import { BillingPricingModule } from '@iconicedu/api/modules/billing/billing-pricing.module';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { NotificationPreferencesModule } from '@iconicedu/api/modules/notification-preferences/notification-preferences.module';
import { ProfilesController } from '@iconicedu/api/modules/profiles/profiles.controller';
import { ProfilesService } from '@iconicedu/api/modules/profiles/profiles.service';

@Module({
  imports: [AuthModule, NotificationPreferencesModule, BillingPricingModule],
  controllers: [
    ProfilesController,
    FamilyChildInvitesController,
    FamilyInvitesController,
  ],
  providers: [
    FamilyChildInvitesService,
    FamilyInvitesService,
    ProfileSelfServiceService,
    ProfileSettingsService,
    ProfileViewsService,
    ProfilesService,
    TimezoneLocationService,
  ],
})
export class ProfilesModule {}
