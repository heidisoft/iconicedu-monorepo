import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  Max,
  Min,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  ValidateNested,
} from 'class-validator';
import {
  CHECKOUT_UIS,
  type ActivateStudentPayload,
  type AddEarlierLessonsPayload,
  type CheckoutUi,
  type FirstCreditPurchaseOption,
  type PastLessonsPayment,
  type PastLessonsStudentPayload,
  type PreviewPastLessonsPayload,
  type TutoringPaymentOption,
} from '@iconicedu/shared-types';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { CheckoutCardDto } from '@iconicedu/api/modules/billing/checkout-card.dto';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { BookingAdminService } from './booking-admin.service';
import { BookingCheckoutService } from './booking-checkout.service';
import { BookingHoldsService, type CreateHoldInput } from './booking-holds.service';
import { BookingSlotsService, type SlotSearchQuery } from './booking-slots.service';
import {
  ClassroomActivationService,
  type ClassroomActivationInput,
} from './classroom-activation.service';
import { ClassroomProvisioningService } from './classroom-provisioning.service';

class SlotSearchQueryDto implements SlotSearchQuery {
  @IsUUID() learnerProfileId!: string;
  @IsUUID() subjectId!: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) weekStart!: string;
  @IsString() @Length(1, 64) displayTimezone!: string;
  @IsOptional() @IsString() @Length(4, 20) tutorCode?: string;
  @IsOptional() @IsUUID() tutorProfileId?: string;
  @IsOptional() @IsUUID() afterTutorProfileId?: string;
}

class BookableTutorsQueryDto {
  @IsUUID() learnerProfileId!: string;
  @IsUUID() subjectId!: string;
}

class LearnerGradeDto {
  @IsString() @Length(1, 40) gradeLevel!: string;
}

class TutorCodeLookupDto {
  @IsUUID() learnerProfileId!: string;
  @IsString() @Length(4, 20) code!: string;
}

class CreateHoldDto implements CreateHoldInput {
  @IsString() @Length(8, 200) @Matches(/^[\w:.-]+$/) operationKey!: string;
  @IsUUID() learnerProfileId!: string;
  @IsUUID() subjectId!: string;
  @IsUUID() tutorProfileId!: string;
  @IsISO8601({ strict: true }) firstLessonAt!: string;
  @Matches(/^[0-9a-f]{64}$/) quoteVersion!: string;
  @IsIn(['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'])
  recurrenceWeekday!: CreateHoldInput['recurrenceWeekday'];
  @Matches(/^([01][0-9]|2[0-3]):[0-5][0-9]$/) recurrenceLocalTime!: string;
  @IsString() @Length(1, 64) recurrenceTimezone!: string;
  @IsOptional() @IsUUID() billingFamilyId?: string;
  @IsOptional()
  @IsIn(['first_lesson', 'rest_of_month', 'this_and_next_month', 'lesson_count'])
  firstPurchase?: FirstCreditPurchaseOption;
  @IsOptional() @IsString() @Length(4, 20) tutorCode?: string;
}

class StaffCreateHoldDto extends CreateHoldDto {
  @IsUUID() declare billingFamilyId: string;
}

class StaffConfirmPayAfterDto {
  @IsString() @Length(1, 64) @Matches(/\S/) termsVersion!: string;
  @IsUUID() payingGuardianAccountId!: string;
  /** How and when the guardian agreed, for the audit record (REQ-023). */
  @IsString() @Length(3, 1000) @Matches(/\S/) consentNote!: string;
}

/** TASK-023: staff approve a pay-after booking from a past-due family. */
class ApprovePastDueBookingDto {
  @IsString() @Length(3, 1000) note!: string;
}

class StaffConfirmWithCreditDto {
  @IsUUID() payingGuardianAccountId!: string;
}

class AcceptPayAfterDto {
  @IsString() @Length(1, 64) @Matches(/\S/) termsVersion!: string;
}

class StartCheckoutDto extends CheckoutCardDto {
  /** The quote the family accepted; checkout refuses if the hold has changed. */
  @Matches(/^[0-9a-f]{64}$/) quoteVersion!: string;
  /** Web app path to return to after paying or cancelling. */
  @IsString() @Length(1, 300) returnPath!: string;
  /** The form on our own page, or Stripe's hosted page (default) (ADR-030). */
  @IsOptional() @IsIn(CHECKOUT_UIS) ui?: CheckoutUi;
}

class ActivationProjectionQuery {
  @IsOptional() @IsUUID() learnerProfileId?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}$/) month?: string;
  @IsOptional()
  @IsIn(['lesson_credit', 'pay_after'])
  paymentOption?: TutoringPaymentOption;
}

class ActivateStudentDto implements ActivateStudentPayload {
  @IsOptional() @IsUUID() learnerProfileId?: string;
  @IsUUID() billingFamilyId!: string;
  @IsOptional()
  @IsIn(['lesson_credit', 'pay_after'])
  paymentOption?: TutoringPaymentOption;
  @IsOptional() @IsUUID() payingGuardianAccountId?: string;
  @IsOptional() @IsString() @Length(1, 64) termsVersion?: string;
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000) openingCreditMinor?: number;
  @IsOptional() @IsString() @Length(2, 200) openingCreditReference?: string;
  @IsOptional() @IsIn(['bill', 'credit']) pastLessonsPayment?: PastLessonsPayment;
}

class ActivateClassroomDto
  extends ActivateStudentDto
  implements ClassroomActivationInput
{
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) billingStartDate?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) regularBillingFrom?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ActivateStudentDto)
  classmates?: ActivateStudentDto[];
  @IsOptional() @IsBoolean() pastPaymentsReviewed?: boolean;
  @IsBoolean() legacyCollectionClosed!: boolean;
  @IsString() @Length(3, 1000) @Matches(/\S/) reason!: string;
}

class PastLessonsStudentDto implements PastLessonsStudentPayload {
  @IsUUID() learnerProfileId!: string;
  @IsUUID() billingFamilyId!: string;
  @IsIn(['bill', 'credit']) pastLessonsPayment!: PastLessonsPayment;
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000) openingCreditMinor?: number;
  @IsOptional() @IsString() @Length(2, 200) openingCreditReference?: string;
}

class PreviewPastLessonsDto implements PreviewPastLessonsPayload {
  @Matches(/^\d{4}-\d{2}-\d{2}$/) billingStartDate!: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) regularBillingFrom?: string;
  @IsOptional() @IsBoolean() pastPaymentsReviewed?: boolean;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(51)
  @ValidateNested({ each: true })
  @Type(() => PastLessonsStudentDto)
  students!: PastLessonsStudentDto[];
}

class AddEarlierLessonsDto
  extends PreviewPastLessonsDto
  implements AddEarlierLessonsPayload
{
  @IsBoolean() legacyCollectionClosed!: boolean;
  @IsString() @Length(3, 1000) @Matches(/\S/) reason!: string;
}

class ClosureDto {
  @IsISO8601({ strict: true }) startsAt!: string;
  @IsISO8601({ strict: true }) endsAt!: string;
  @IsString() @Length(1, 200) @Matches(/\S/) reason!: string;
}

@Controller('booking/:orgId')
@UseGuards(AuthGuard)
export class BookingController {
  constructor(
    private readonly slots: BookingSlotsService,
    private readonly holds: BookingHoldsService,
    private readonly checkouts: BookingCheckoutService,
  ) {}

  @Get('options')
  @Header('Cache-Control', 'no-store')
  options(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
  ) {
    return this.slots.options(req.user.id, orgId);
  }

  /** REQ-001: add a learner's missing grade from inside the booking flow. */
  @Put('learners/:learnerProfileId/grade')
  setLearnerGrade(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('learnerProfileId', ParseUUIDPipe) learnerProfileId: string,
    @Body() body: LearnerGradeDto,
  ) {
    return this.slots.setLearnerGrade(
      req.user.id,
      orgId,
      learnerProfileId,
      body.gradeLevel,
    );
  }

  @Get('slots')
  @Header('Cache-Control', 'no-store')
  searchSlots(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: SlotSearchQueryDto,
  ) {
    return this.slots.search(req.user.id, orgId, query);
  }

  /** Browse by teacher: tutors who can take this learner for this subject. */
  @Get('tutors')
  @Header('Cache-Control', 'no-store')
  listTutors(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: BookableTutorsQueryDto,
  ) {
    return this.slots.tutors(req.user.id, orgId, query);
  }

  @Post('tutor-code')
  @Header('Cache-Control', 'no-store')
  lookupTutorCode(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: TutorCodeLookupDto,
  ) {
    return this.slots.lookupTutorCode(req.user.id, orgId, body);
  }

  @Post('holds')
  @Header('Cache-Control', 'no-store')
  createHold(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: CreateHoldDto,
  ) {
    return this.holds.create(req.user.id, orgId, body);
  }

  @Get('holds/:holdId')
  @Header('Cache-Control', 'no-store')
  getHold(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('holdId', ParseUUIDPipe) holdId: string,
  ) {
    return this.holds.get(req.user.id, orgId, holdId);
  }

  @Post('holds/:holdId/release')
  @Header('Cache-Control', 'no-store')
  releaseHold(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('holdId', ParseUUIDPipe) holdId: string,
  ) {
    return this.holds.release(req.user.id, orgId, holdId);
  }

  @Post('holds/:holdId/accept-pay-after')
  @Header('Cache-Control', 'no-store')
  acceptPayAfter(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('holdId', ParseUUIDPipe) holdId: string,
    @Body() body: AcceptPayAfterDto,
  ) {
    return this.holds.acceptPayAfter(req.user.id, orgId, holdId, body);
  }

  /** TASK-006: the Stripe payment page for a lesson-credit hold. */
  /** Credit on hand covers the first purchase: confirm without paying. */
  @Post('holds/:holdId/confirm-with-credit')
  confirmWithCredit(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('holdId', ParseUUIDPipe) holdId: string,
  ) {
    return this.holds.confirmWithCredit(req.user.id, orgId, holdId);
  }

  @Post('holds/:holdId/checkout')
  @Header('Cache-Control', 'no-store')
  startCheckout(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('holdId', ParseUUIDPipe) holdId: string,
    @Body() body: StartCheckoutDto,
  ) {
    return this.checkouts.start(req.user.id, orgId, holdId, {
      ...body,
      payerEmail: req.user.email,
    });
  }
}

@Controller('booking/:orgId/admin')
@UseGuards(AuthGuard)
export class BookingAdminController {
  constructor(
    private readonly admin: BookingAdminService,
    private readonly classrooms: ClassroomProvisioningService,
    private readonly activation: ClassroomActivationService,
    private readonly checkouts: BookingCheckoutService,
    private readonly slots: BookingSlotsService,
    private readonly holds: BookingHoldsService,
  ) {}

  /** TASK-033: search times for a family's learner. */
  @Get('slots')
  @Header('Cache-Control', 'no-store')
  searchForFamily(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: SlotSearchQueryDto,
  ) {
    return this.slots.searchForFamily(req.user.id, orgId, query);
  }

  /** TASK-033: tutors staff can choose from for a family's learner. */
  @Get('tutors')
  @Header('Cache-Control', 'no-store')
  tutorsForFamily(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: BookableTutorsQueryDto,
  ) {
    return this.slots.tutorsForFamily(req.user.id, orgId, query);
  }

  /** TASK-033: hold a time on a family's behalf (staff hold time applies). */
  @Post('holds')
  createForFamily(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: StaffCreateHoldDto,
  ) {
    return this.holds.createForFamily(req.user.id, orgId, body);
  }

  /** TASK-033: send or resend the family the link to finish the booking. */
  @Post('holds/:holdId/payment-request')
  sendPaymentRequest(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('holdId', ParseUUIDPipe) holdId: string,
  ) {
    return this.holds.sendPaymentRequest(req.user.id, orgId, holdId);
  }

  /** TASK-033: confirm pay-after with the guardian's consent, recorded by staff. */
  @Post('holds/:holdId/confirm-pay-after')
  confirmPayAfterForFamily(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('holdId', ParseUUIDPipe) holdId: string,
    @Body() body: StaffConfirmPayAfterDto,
  ) {
    return this.holds.confirmPayAfterForFamily(req.user.id, orgId, holdId, body);
  }

  /** TASK-023: approve a pay-after booking held for a family with a past-due balance. */
  @Post('holds/:holdId/approve-past-due')
  approvePastDueBooking(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('holdId', ParseUUIDPipe) holdId: string,
    @Body() body: ApprovePastDueBookingDto,
  ) {
    return this.holds.approvePastDueBooking(req.user.id, orgId, holdId, body);
  }

  /** TASK-023: decline it, releasing the time and telling the family why. */
  @Post('holds/:holdId/decline-past-due')
  declinePastDueBooking(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('holdId', ParseUUIDPipe) holdId: string,
    @Body() body: ApprovePastDueBookingDto,
  ) {
    return this.holds.declinePastDueBooking(req.user.id, orgId, holdId, body);
  }

  /** TASK-033: confirm with the family's credit on hand, for the guardian who pays. */
  @Post('holds/:holdId/confirm-with-credit')
  confirmWithCreditForFamily(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('holdId', ParseUUIDPipe) holdId: string,
    @Body() body: StaffConfirmWithCreditDto,
  ) {
    return this.holds.confirmWithCreditForFamily(req.user.id, orgId, holdId, body);
  }

  @Post('holds/:holdId/release')
  releaseForFamily(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('holdId', ParseUUIDPipe) holdId: string,
  ) {
    return this.holds.releaseForFamily(req.user.id, orgId, holdId);
  }

  /** Paid checkouts that need staff: kept as credit, lessons unreserved, or unsettled. */
  @Get('checkouts/exceptions')
  @Header('Cache-Control', 'no-store')
  checkoutExceptions(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
  ) {
    return this.checkouts.listExceptions(req.user.id, orgId);
  }

  /**
   * TASK-041 dry run: existing classrooms not yet in billing, with the payer,
   * rate and start date each would use and every issue to resolve. Writes nothing.
   */
  @Get('classroom-activation/dry-run')
  @Header('Cache-Control', 'no-store')
  classroomActivationDryRun(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
  ) {
    return this.activation.dryRun(req.user.id, orgId);
  }

  /** TASK-041 shadow check: what a month would charge for this classroom. Writes nothing. */
  @Get('classroom-activation/:learningSpaceId/projection')
  @Header('Cache-Control', 'no-store')
  classroomActivationProjection(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('learningSpaceId', ParseUUIDPipe) learningSpaceId: string,
    @Query() query: ActivationProjectionQuery,
  ) {
    return this.activation.projection(req.user.id, orgId, learningSpaceId, query);
  }

  /** TASK-041: start monthly billing for an existing classroom. */
  @Post('classroom-activation/:learningSpaceId/activate')
  @Header('Cache-Control', 'no-store')
  activateClassroom(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('learningSpaceId', ParseUUIDPipe) learningSpaceId: string,
    @Body() body: ActivateClassroomDto,
  ) {
    return this.activation.activate(req.user.id, orgId, learningSpaceId, body);
  }

  /** ADR-045: what billing from a past date would charge, lesson by lesson. Saves nothing. */
  @Post('classroom-activation/:learningSpaceId/past-lessons')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  previewPastLessons(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('learningSpaceId', ParseUUIDPipe) learningSpaceId: string,
    @Body() body: PreviewPastLessonsDto,
  ) {
    return this.activation.previewPastLessons(req.user.id, orgId, learningSpaceId, body);
  }

  /** ADR-045 §8: bills earlier lessons of a classroom activated already. */
  @Post('classroom-activation/:learningSpaceId/earlier-lessons')
  @Header('Cache-Control', 'no-store')
  addEarlierLessons(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('learningSpaceId', ParseUUIDPipe) learningSpaceId: string,
    @Body() body: AddEarlierLessonsDto,
  ) {
    return this.activation.addEarlierLessons(req.user.id, orgId, learningSpaceId, body);
  }

  /** Confirmed bookings whose classroom is not created yet, with the last error. */
  @Get('enrollments/provisioning')
  @Header('Cache-Control', 'no-store')
  listPendingClassrooms(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
  ) {
    return this.classrooms.listPendingForStaff(req.user.id, orgId);
  }

  /** Retries creating the classroom for a confirmed enrollment. Safe to repeat. */
  @Post('enrollments/:enrollmentId/provision')
  @Header('Cache-Control', 'no-store')
  provisionClassroom(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('enrollmentId', ParseUUIDPipe) enrollmentId: string,
  ) {
    return this.classrooms.retryAsStaff(req.user.id, orgId, enrollmentId);
  }

  @Post('closures')
  createClosure(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: ClosureDto,
  ) {
    return this.admin.createClosure(req.user.id, orgId, body);
  }

  @Delete('closures/:closureId')
  cancelClosure(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('closureId', ParseUUIDPipe) closureId: string,
  ) {
    return this.admin.cancelClosure(req.user.id, orgId, closureId);
  }

  @Post('tutors/:tutorProfileId/codes')
  @Header('Cache-Control', 'no-store')
  issueTutorCode(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('tutorProfileId', ParseUUIDPipe) tutorProfileId: string,
  ) {
    return this.admin.issueTutorCode(req.user.id, orgId, tutorProfileId);
  }

  @Delete('tutor-codes/:codeId')
  revokeTutorCode(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('codeId', ParseUUIDPipe) codeId: string,
  ) {
    return this.admin.revokeTutorCode(req.user.id, orgId, codeId);
  }
}
