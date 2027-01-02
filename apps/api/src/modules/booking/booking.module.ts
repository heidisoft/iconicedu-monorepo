import { FxModule } from '@iconicedu/api/modules/fx/fx.module';
import { BillingPricingModule } from '@iconicedu/api/modules/billing/billing-pricing.module';
import { Module } from '@nestjs/common';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { PaymentProvidersModule } from '@iconicedu/api/modules/payments/payment-providers.module';
import { SchedulesModule } from '@iconicedu/api/modules/schedules/schedules.module';
import { RemindersModule } from '@iconicedu/api/modules/reminders/reminders.module';
import { GradeChangesController } from './grade-changes.controller';
import { GradeChangesService } from './grade-changes.service';
import { EnrollmentChangesService } from './enrollment-changes.service';
import { StaffFamilyCurrencyController } from './staff-family-currency.controller';
import { PastDueEnforcementService } from './past-due-enforcement.service';
import {
  FamilyExtraLessonsController,
  StaffExtraLessonsController,
  FamilyLessonChangesController,
  IntroductoryGuaranteeController,
  LessonChangesController,
  MyLessonsController,
  SessionAttendanceController,
  StaffSessionsController,
  TutorLessonChangesController,
} from './lesson-changes.controller';
import { LessonChangesService } from './lesson-changes.service';
import { ExtraLessonsService } from './extra-lessons.service';
import { SessionAttendanceService } from './session-attendance.service';
import { SessionCompletionsModule } from '@iconicedu/api/modules/session-completions/session-completions.module';
import { StaffSessionsService } from './staff-sessions.service';
import { LessonTallyController } from './lesson-tally.controller';
import { LessonTallyService } from './lesson-tally.service';
import {
  StaffTutorInviteController,
  TutorInviteController,
  TutorLinksPublicController,
} from './tutor-invites.controller';
import { TutorInvitesService } from './tutor-invites.service';
import {
  FamilyLessonProposalsController,
  StaffLessonProposalsController,
  TutorLessonProposalsController,
} from './lesson-proposals.controller';
import { LessonProposalsService } from './lesson-proposals.service';
import {
  FamilyClassOffersController,
  StaffClassOffersController,
  TutorClassOffersController,
} from './class-offers.controller';
import { ClassOffersService } from './class-offers.service';
import { BookingCheckoutService } from './booking-checkout.service';
import { BookingAdminService } from './booking-admin.service';
import { BookingConflictModule } from './booking-conflict.module';
import { BookingFunnel } from './booking-funnel';
import { BookingAdminController, BookingController } from './booking.controller';
import { BookingHoldsService } from './booking-holds.service';
import { BookingSlotsService } from './booking-slots.service';
import { ClassroomActivationService } from './classroom-activation.service';
import { ClassroomMemberSyncService } from './classroom-member-sync.service';
import { ClassroomProvisioningDispatchController } from './classroom-provisioning-dispatch.controller';
import { ClassroomProvisioningService } from './classroom-provisioning.service';
import { TutorBookingController } from './tutor-booking.controller';
import { TutorBookingService } from './tutor-booking.service';

@Module({
  imports: [
    AuthModule,
    BookingConflictModule,
    SchedulesModule,
    PaymentProvidersModule,
    BillingPricingModule,
    FxModule,
    RemindersModule,
    SessionCompletionsModule,
  ],
  controllers: [
    StaffFamilyCurrencyController,
    BookingController,
    BookingAdminController,
    ClassroomProvisioningDispatchController,
    TutorBookingController,
    LessonChangesController,
    GradeChangesController,
    FamilyLessonChangesController,
    FamilyExtraLessonsController,
    StaffExtraLessonsController,
    IntroductoryGuaranteeController,
    MyLessonsController,
    SessionAttendanceController,
    StaffSessionsController,
    TutorLessonChangesController,
    LessonTallyController,
    TutorInviteController,
    StaffTutorInviteController,
    TutorLinksPublicController,
    TutorLessonProposalsController,
    FamilyLessonProposalsController,
    StaffLessonProposalsController,
    TutorClassOffersController,
    FamilyClassOffersController,
    StaffClassOffersController,
  ],
  providers: [
    BookingFunnel,
    BookingSlotsService,
    BookingHoldsService,
    BookingCheckoutService,
    BookingAdminService,
    ClassroomProvisioningService,
    ClassroomMemberSyncService,
    ClassroomActivationService,
    TutorBookingService,
    LessonChangesService,
    ExtraLessonsService,
    EnrollmentChangesService,
    GradeChangesService,
    PastDueEnforcementService,
    SessionAttendanceService,
    StaffSessionsService,
    LessonTallyService,
    TutorInvitesService,
    LessonProposalsService,
    ClassOffersService,
  ],
})
export class BookingModule {}
