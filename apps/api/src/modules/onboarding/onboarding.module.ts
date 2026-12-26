import { ReferralsModule } from '@iconicedu/api/modules/referrals/referrals.module';
import { Module } from '@nestjs/common';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { BillingPricingModule } from '@iconicedu/api/modules/billing/billing-pricing.module';
import { NotificationPreferencesModule } from '@iconicedu/api/modules/notification-preferences/notification-preferences.module';
import { OnboardingController } from '@iconicedu/api/modules/onboarding/onboarding.controller';
import { OnboardingService } from '@iconicedu/api/modules/onboarding/onboarding.service';
import { ProfileOnboardingStatusService } from '@iconicedu/api/modules/onboarding/profile-onboarding-status.service';

@Module({
  imports: [
    AuthModule,
    BillingPricingModule,
    NotificationPreferencesModule,
    ReferralsModule,
  ],
  controllers: [OnboardingController],
  providers: [OnboardingService, ProfileOnboardingStatusService],
})
export class OnboardingModule {}
