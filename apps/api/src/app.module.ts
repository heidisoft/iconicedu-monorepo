import { ReferralsModule } from '@iconicedu/api/modules/referrals/referrals.module';
import { WhiteboardsModule } from './modules/whiteboards/whiteboards.module';
import { Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { loggerParams } from '@iconicedu/api/observability/logger';
import { AuditModule } from '@iconicedu/api/modules/audit/audit.module';
import { AdminToolsModule } from '@iconicedu/api/modules/admin-tools/admin-tools.module';
import { AdminUsersModule } from '@iconicedu/api/modules/admin-users/admin-users.module';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { PrismaModule } from '@iconicedu/api/prisma/prisma.module';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { ChannelsModule } from '@iconicedu/api/modules/channels/channels.module';
import { OrgRolesModule } from '@iconicedu/api/modules/org-roles/org-roles.module';
import { OrgGovernanceModule } from '@iconicedu/api/modules/org-governance/org-governance.module';
import { ClassroomDefaultsModule } from '@iconicedu/api/modules/classroom-defaults/classroom-defaults.module';
import { OrgAddOnsModule } from '@iconicedu/api/modules/org-add-ons/org-add-ons.module';
import { LiveSessionsModule } from '@iconicedu/api/modules/live-sessions/live-sessions.module';
import { MessagesModule } from '@iconicedu/api/modules/messages/messages.module';
import { AiAssistModule } from '@iconicedu/api/modules/ai-assist/ai-assist.module';
import { OrgAiSettingsModule } from '@iconicedu/api/modules/org-ai-settings/org-ai-settings.module';
import { OrgProfileModule } from '@iconicedu/api/modules/org-profile/org-profile.module';
import { BillingPricingModule } from '@iconicedu/api/modules/billing/billing-pricing.module';
import { BookingModule } from '@iconicedu/api/modules/booking/booking.module';
import { PaymentProvidersModule } from '@iconicedu/api/modules/payments/payment-providers.module';
import { GiftsModule } from '@iconicedu/api/modules/gifts/gifts.module';
import { ReportsModule } from '@iconicedu/api/modules/reports/reports.module';
import { StaffHomeModule } from '@iconicedu/api/modules/staff-home/staff-home.module';
import { FxModule } from '@iconicedu/api/modules/fx/fx.module';
import { MessagePinsModule } from '@iconicedu/api/modules/message-pins/message-pins.module';
import { MessageSearchModule } from '@iconicedu/api/modules/message-search/message-search.module';
import { ScheduledMessagesModule } from '@iconicedu/api/modules/scheduled-messages/scheduled-messages.module';
import { RemindersModule } from '@iconicedu/api/modules/reminders/reminders.module';
import { AnalyticsModule } from '@iconicedu/api/analytics/analytics.module';
import { ActivityFeedModule } from '@iconicedu/api/modules/activity-feed/activity-feed.module';
import { SubjectCatalogModule } from '@iconicedu/api/modules/subject-catalog/subject-catalog.module';
import { SessionCompletionsModule } from '@iconicedu/api/modules/session-completions/session-completions.module';
import { ReactionsModule } from '@iconicedu/api/modules/reactions/reactions.module';
import { PushTokensModule } from '@iconicedu/api/modules/push-tokens/push-tokens.module';
import { ThreadsModule } from '@iconicedu/api/modules/threads/threads.module';
import { ProfilesModule } from '@iconicedu/api/modules/profiles/profiles.module';
import { AccountsModule } from '@iconicedu/api/modules/accounts/accounts.module';
import { OrgDirectoryModule } from '@iconicedu/api/modules/org-directory/org-directory.module';
import { NotificationPreferencesModule } from '@iconicedu/api/modules/notification-preferences/notification-preferences.module';
import { EventsModule } from '@iconicedu/api/modules/events/events.module';
import { PresenceModule } from '@iconicedu/api/modules/presence/presence.module';
import { ConversationAuditModule } from '@iconicedu/api/modules/conversation-audit/conversation-audit.module';
import { CommunityModule } from '@iconicedu/api/modules/community/community.module';
import { StaffAssignmentsModule } from '@iconicedu/api/modules/staff-assignments/staff-assignments.module';
import { StaffTeamsModule } from '@iconicedu/api/modules/staff-teams/staff-teams.module';
import { TutorOptionsModule } from '@iconicedu/api/modules/tutor-options/tutor-options.module';
import { MessageReportsModule } from '@iconicedu/api/modules/message-reports/message-reports.module';
import { SupportModule } from '@iconicedu/api/modules/support/support.module';
import { SpacesModule } from '@iconicedu/api/modules/spaces/spaces.module';
import { SchedulesModule } from '@iconicedu/api/modules/schedules/schedules.module';
import { OnboardingModule } from '@iconicedu/api/modules/onboarding/onboarding.module';
import { AssessmentCurriculumModule } from '@iconicedu/api/modules/assessment-curriculum/assessment-curriculum.module';
import { AssessmentItemsModule } from '@iconicedu/api/modules/assessment-items/assessment-items.module';
import { AssessmentTestsModule } from '@iconicedu/api/modules/assessment-tests/assessment-tests.module';
import { AssessmentDeliveriesModule } from '@iconicedu/api/modules/assessment-deliveries/assessment-deliveries.module';
import { AssessmentSessionsModule } from '@iconicedu/api/modules/assessment-sessions/assessment-sessions.module';
import { AssessmentResultsModule } from '@iconicedu/api/modules/assessment-results/assessment-results.module';
import { GlobalExceptionFilter } from '@iconicedu/api/observability/global-exception.filter';
import { RequestLoggingInterceptor } from '@iconicedu/api/observability/request-logging.interceptor';

@Module({
  imports: [
    WhiteboardsModule,
    ConfigModule.forRoot({ isGlobal: true }),
    LoggerModule.forRoot(loggerParams()),
    PrismaModule,
    AuditModule,
    AnalyticsModule,
    AuthModule,
    AdminToolsModule,
    AdminUsersModule,
    ChannelsModule,
    OrgRolesModule,
    OrgGovernanceModule,
    ConversationAuditModule,
    SupportModule,
    CommunityModule,
    StaffAssignmentsModule,
    StaffTeamsModule,
    TutorOptionsModule,
    MessageReportsModule,
    ClassroomDefaultsModule,
    OrgAddOnsModule,
    LiveSessionsModule,
    MessagesModule,
    AiAssistModule,
    OrgAiSettingsModule,
    OrgProfileModule,
    ReportsModule,
    StaffHomeModule,
    BillingPricingModule,
    BookingModule,
    PaymentProvidersModule,
    GiftsModule,
    FxModule,
    MessagePinsModule,
    MessageSearchModule,
    ScheduledMessagesModule,
    ActivityFeedModule,
    SubjectCatalogModule,
    SessionCompletionsModule,
    RemindersModule,
    ReactionsModule,
    PushTokensModule,
    ThreadsModule,
    ProfilesModule,
    AccountsModule,
    OrgDirectoryModule,
    NotificationPreferencesModule,
    EventsModule,
    PresenceModule,
    SpacesModule,
    SchedulesModule,
    OnboardingModule,
    ReferralsModule,
    AssessmentCurriculumModule,
    AssessmentItemsModule,
    AssessmentTestsModule,
    AssessmentDeliveriesModule,
    AssessmentSessionsModule,
    AssessmentResultsModule,
  ],
  providers: [
    {
      provide: APP_FILTER,
      useClass: GlobalExceptionFilter,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: RequestLoggingInterceptor,
    },
  ],
})
export class AppModule {}
