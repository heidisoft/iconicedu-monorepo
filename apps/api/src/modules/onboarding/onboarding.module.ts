import { ReferralsModule } from '@iconicedu/api/modules/referrals/referrals.module';
import { Module } from '@nestjs/common';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { BillingPricingModule } from '@iconicedu/api/modules/billing/billing-pricing.module';
import { NotificationPreferencesModule } from '@iconicedu/api/modules/notification-preferences/notification-preferences.module';
import { MessagesModule } from '@iconicedu/api/modules/messages/messages.module';
import { SubjectCatalogModule } from '@iconicedu/api/modules/subject-catalog/subject-catalog.module';
import { ClassRequestService } from '@iconicedu/api/modules/onboarding/class-request.service';
import { OnboardingController } from '@iconicedu/api/modules/onboarding/onboarding.controller';
import { OnboardingService } from '@iconicedu/api/modules/onboarding/onboarding.service';
import { ProfileOnboardingStatusService } from '@iconicedu/api/modules/onboarding/profile-onboarding-status.service';

@Module({
  imports: [
    AuthModule,
    BillingPricingModule,
    NotificationPreferencesModule,
    ReferralsModule,
    MessagesModule,
    SubjectCatalogModule,
  ],
  controllers: [OnboardingController],
  providers: [OnboardingService, ProfileOnboardingStatusService, ClassRequestService],
})
export class OnboardingModule {}
