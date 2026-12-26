import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import {
  BillingSettingsService,
  type BillingSettingsSubmission,
  type ClassOfferingSubmission,
} from './billing-settings.service';

const FIRST_PURCHASES = [
  'first_lesson',
  'rest_of_month',
  'this_and_next_month',
  'lesson_count',
] as const;

class EffectiveChangeDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  effectiveFrom!: string;

  @IsString()
  @Length(1, 500)
  @Matches(/\S/)
  reason!: string;
}

class PublishBillingSettingsDto
  extends EffectiveChangeDto
  implements BillingSettingsSubmission
{
  @Matches(/^[A-Z]{3}$/)
  currency!: string;

  @IsString()
  @Length(1, 64)
  billingTimezone!: string;

  @IsOptional() @IsInt() @Min(5) @Max(120) selfHoldMinutes?: number;
  @IsOptional() @IsInt() @Min(1) @Max(168) staffHoldHours?: number;
  @IsOptional() @IsInt() @Min(0) @Max(31) noticeWindowDays?: number;
  @IsOptional() @IsInt() @Min(0) @Max(14) completionCutoffDays?: number;
  @IsOptional() @IsInt() @Min(0) @Max(60) dueWindowDays?: number;
  @IsOptional() @IsInt() @Min(0) @Max(60) gracePeriodDays?: number;
  @IsOptional() @IsInt() @Min(1) @Max(30) refundTargetBusinessDays?: number;
  @IsOptional() @IsInt() @Min(0) @Max(8) paymentAllowanceWeeks?: number;
  @IsOptional() @IsInt() @Min(0) @Max(60) newClassNoticeDays?: number;
  @IsOptional() @IsInt() @Min(0) @Max(90) rateChangeNoticeDays?: number;
  @IsOptional() @IsIn(['auto_send', 'staff_review']) monthEndReview?:
    | 'auto_send'
    | 'staff_review';
  // TASK-030: tutor pay timing, short lessons and family price visibility.
  @IsOptional() @IsIn(['on_delivery', 'on_collection']) tutorPayTiming?:
    | 'on_delivery'
    | 'on_collection';
  @IsOptional() @IsIn(['cover_up', 'prorate']) shortLessonPolicy?: 'cover_up' | 'prorate';
  @IsOptional() @IsInt() @Min(1) @Max(365) coverUpDeadlineDays?: number;
  @IsOptional() @IsBoolean() adaptivePricing?: boolean;
  // Family credit: top-up bounds, the weekly auto-reload ceiling, reloads a day.
  @IsOptional() @IsInt() @Min(100) @Max(100_000_000) creditTopUpMinMinor?: number;
  @IsOptional() @IsInt() @Min(100) @Max(100_000_000) creditTopUpMaxMinor?: number;
  @IsOptional() @IsInt() @Min(100) @Max(100_000_000) autoReloadWeeklyCapMaxMinor?: number;
  @IsOptional() @IsInt() @Min(1) @Max(5) autoReloadMaxPerDay?: number;
}

class PublishClassOfferingDto
  extends EffectiveChangeDto
  implements ClassOfferingSubmission
{
  @IsOptional() @IsUUID() subjectId?: string;
  @IsInt() @Min(15) @Max(240) durationMinutes!: number;
  @IsInt() @Min(15) @Max(240) baseMinutes!: number;
  @IsOptional() @IsInt() @Min(1) @Max(26) bookingHorizonWeeks?: number;
  /** Overrides the organization's new-class notice; omit to use it. */
  @IsOptional() @IsInt() @Min(0) @Max(60) newClassNoticeDays?: number;
  @IsOptional() @IsInt() @Min(0) @Max(336) cancellationCutoffHours?: number;
  @IsOptional() @IsBoolean() lateCancellationBillable?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(10) lateCancelAllowancePerMonth?: number;
  @IsOptional() @IsInt() @Min(1) @Max(60) lateCancelMakeUpDays?: number;
  @IsOptional() @IsInt() @Min(0) @Max(10_000) lateCancelTutorShareBps?: number;
  @IsOptional() @IsInt() @Min(0) @Max(336) familyMoveNoticeHours?: number;
  @IsOptional() @IsBoolean() noShowBillable?: boolean;
  @IsIn(['lesson_credit', 'pay_after']) defaultPaymentOption!:
    | 'lesson_credit'
    | 'pay_after';

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(4)
  @IsIn(FIRST_PURCHASES, { each: true })
  allowedFirstPurchases!: ClassOfferingSubmission['allowedFirstPurchases'];

  @IsIn(FIRST_PURCHASES)
  defaultFirstPurchase!: ClassOfferingSubmission['defaultFirstPurchase'];
  @IsOptional() @IsInt() @Min(1) @Max(52) firstPurchaseLessonCount?: number;
  @IsOptional()
  @IsIn(['none', 'first_recurring_lesson_free', 'first_week_free'])
  introductoryOffer?: 'none' | 'first_recurring_lesson_free' | 'first_week_free';
}

class SetAcademyCurrencyDto {
  @Matches(/^[A-Za-z]{3}$/)
  currency!: string;

  @IsString()
  @Length(1, 500)
  @Matches(/\S/)
  reason!: string;
}

@Controller('billing/:orgId/settings')
@UseGuards(AuthGuard)
export class BillingSettingsController {
  constructor(private readonly settings: BillingSettingsService) {}

  @Post()
  @Header('Cache-Control', 'no-store')
  publishSettings(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: PublishBillingSettingsDto,
  ) {
    return this.settings.publishSettings(req.user.id, orgId, body);
  }

  @Get('academy-currency')
  @Header('Cache-Control', 'no-store')
  academyCurrency(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
  ) {
    return this.settings.academyCurrency(req.user.id, orgId);
  }

  @Put('academy-currency')
  @Header('Cache-Control', 'no-store')
  setAcademyCurrency(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: SetAcademyCurrencyDto,
  ) {
    return this.settings.setAcademyCurrency(req.user.id, orgId, body);
  }

  @Post('offerings')
  @Header('Cache-Control', 'no-store')
  publishOffering(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: PublishClassOfferingDto,
  ) {
    return this.settings.publishOffering(req.user.id, orgId, body);
  }
}
