import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  IsIn,
  IsBoolean,
  IsInt,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import type {
  FamilyPricingMethod,
  PublishFamilyPricingRulePayload,
  PublishPayFxRatePayload,
  PublishTutorFamilyPricePayload,
  PublishTutorMarginPayload,
  SetTutorPayCurrencyPayload,
} from '@iconicedu/shared-types';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import {
  BillingPricingService,
  type ClassroomPriceOverride,
  type PricingDefaultSubmission,
  type TutorBookingTermsSubmission,
} from './billing-pricing.service';

class ApproveTutorRateDto {
  @IsString()
  @Length(1, 500)
  @Matches(/\S/)
  reason!: string;
}

class EffectivePricingDto extends ApproveTutorRateDto {
  @Matches(/^[A-Z]{3}$/)
  currency!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  effectiveFrom!: string;
}

class PricingAmountDto extends EffectivePricingDto {
  @IsInt()
  @Min(0)
  @Max(2_147_483_647)
  amount!: number;
}

class PreviewOwnClassroomRateDto {
  @Matches(/^[A-Z]{3}$/)
  currency!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  effectiveFrom!: string;

  @IsInt()
  @Min(0)
  @Max(2_147_483_647)
  amount!: number;
}

class PublishRateBoundsDto extends EffectivePricingDto {
  @IsUUID()
  subjectId!: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  allowTutorSubmission?: boolean;

  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  requireStaffApproval?: boolean;
  @IsInt()
  @Min(0)
  @Max(2_147_483_647)
  minimum!: number;

  @IsInt()
  @Min(0)
  @Max(2_147_483_647)
  maximum!: number;
}

class SubmitOwnTutorRateDto extends PricingAmountDto {
  @IsUUID()
  subjectId!: string;
}

class SubmitTutorRateDto extends SubmitOwnTutorRateDto {
  @IsUUID()
  tutorProfileId!: string;
}

class PublishTutorBookingTermsDto
  extends ApproveTutorRateDto
  implements TutorBookingTermsSubmission
{
  @IsUUID()
  subjectId!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  effectiveFrom!: string;

  @IsIn(['lesson_credit', 'pay_after'])
  paymentOption!: 'lesson_credit' | 'pay_after';

  @IsIn(['none', 'first_recurring_lesson_free', 'first_week_free'])
  introductoryOffer!: 'none' | 'first_recurring_lesson_free' | 'first_week_free';
}

class TutorRatesQueryDto {
  /** Defaults to the organization's billing currency on `asOf`. */
  @ValidateIf((_, value) => value !== undefined)
  @Matches(/^[A-Z]{3}$/)
  currency?: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  asOf!: string;
}

class ClassroomBillingQueryDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  asOf!: string;
}

class PublishPricingDefaultDto
  extends PricingAmountDto
  implements PricingDefaultSubmission
{
  @IsIn([
    'subject_rate',
    'subject_margin',
    'organization_margin',
    'subject_family_price',
    'organization_family_price',
  ])
  kind!: PricingDefaultSubmission['kind'];

  @ValidateIf((_, value) => value !== undefined)
  @IsUUID()
  subjectId?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsIn(['fixed', 'percentage'])
  marginUnit?: PricingDefaultSubmission['marginUnit'];
}

class PublishClassroomOverrideDto
  extends PricingAmountDto
  implements ClassroomPriceOverride
{
  @IsIn(['classroom_rate', 'classroom_margin', 'classroom_family_price'])
  kind!: ClassroomPriceOverride['kind'];

  @ValidateIf((_, value) => value !== undefined)
  @IsIn(['fixed', 'percentage'])
  marginUnit?: ClassroomPriceOverride['marginUnit'];

  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @Length(1, 500)
  @Matches(/\S/)
  tutorAgreement?: string;
}

/** ADR-026: a family price per hour for a tutor, or a tutor in one subject. */
class PublishTutorFamilyPriceDto
  extends PricingAmountDto
  implements PublishTutorFamilyPricePayload
{
  @ValidateIf((_, value) => value !== undefined)
  @IsUUID()
  subjectId?: string;
}

/** ADR-027: the academy's margin for a tutor, or a tutor in one subject. */
class PublishTutorMarginDto
  extends PricingAmountDto
  implements PublishTutorMarginPayload
{
  @ValidateIf((_, value) => value !== undefined)
  @IsUUID()
  subjectId?: string;

  @IsIn(['fixed', 'percentage'])
  marginUnit!: PublishTutorMarginPayload['marginUnit'];
}

/** ADR-035: a family pricing rule for the academy, a subject, a tutor or a tutor in one subject. */
class PublishFamilyPricingRuleDto
  extends PricingAmountDto
  implements PublishFamilyPricingRulePayload
{
  @ValidateIf((_, value) => value !== undefined)
  @IsUUID()
  subjectId?: string;

  @IsIn(['fixed_rate', 'plus_amount', 'plus_percent', 'none'])
  method!: FamilyPricingMethod | 'none';
}

/** ADR-026 step 2: pay a tutor in another currency from a month. */
class SetTutorPayCurrencyDto implements SetTutorPayCurrencyPayload {
  @Matches(/^[A-Z]{3}$/)
  currency!: string;

  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  effectiveMonth!: string;

  @IsString()
  @Length(1, 1000)
  reason!: string;
}

class PayFxRatesQueryDto {
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  month!: string;
}

/** ADR-026 step 2: a pay month's exchange rate, in pay units per billing unit. */
class PublishPayFxRateDto implements PublishPayFxRatePayload {
  @Matches(/^[A-Z]{3}$/)
  payCurrency!: string;

  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  month!: string;

  @Matches(/^\d{1,10}(\.\d{1,10})?$/)
  rate!: string;

  @IsString()
  @Length(1, 1000)
  reason!: string;
}

@Controller('billing/:orgId/pricing')
@UseGuards(AuthGuard)
export class BillingPricingController {
  constructor(private readonly pricing: BillingPricingService) {}

  @Get('tutor-rates/pending')
  @Header('Cache-Control', 'no-store')
  listPending(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
  ) {
    return this.pricing.listPending(req.user.id, orgId);
  }

  @Get('tutor-rates/:settingId/preview')
  @Header('Cache-Control', 'no-store')
  previewApproval(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('settingId', ParseUUIDPipe) settingId: string,
  ) {
    return this.pricing.previewApproval(req.user.id, orgId, settingId);
  }

  @Post('tutor-rates/:settingId/approve')
  @Header('Cache-Control', 'no-store')
  approve(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('settingId', ParseUUIDPipe) settingId: string,
    @Body() body: ApproveTutorRateDto,
  ) {
    return this.pricing.approve(req.user.id, orgId, settingId, body.reason);
  }

  @Post('tutor-rates/:settingId/decline')
  @Header('Cache-Control', 'no-store')
  decline(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('settingId', ParseUUIDPipe) settingId: string,
    @Body() body: ApproveTutorRateDto,
  ) {
    return this.pricing.decline(req.user.id, orgId, settingId, body.reason);
  }

  @Post('tutor-rates')
  @Header('Cache-Control', 'no-store')
  submit(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: SubmitTutorRateDto,
  ) {
    return this.pricing.submit(req.user.id, orgId, body);
  }

  @Post('defaults')
  @Header('Cache-Control', 'no-store')
  publishDefault(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: PublishPricingDefaultDto,
  ) {
    return this.pricing.publishDefault(req.user.id, orgId, body);
  }

  @Post('tutor-rates/self')
  @Header('Cache-Control', 'no-store')
  submitOwnRate(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: SubmitOwnTutorRateDto,
  ) {
    return this.pricing.submitAsTutor(req.user.id, orgId, body);
  }

  @Post('tutor-rates/self/classrooms/:classroomId')
  @Header('Cache-Control', 'no-store')
  submitOwnClassroomRate(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('classroomId', ParseUUIDPipe) classroomId: string,
    @Body() body: PricingAmountDto,
  ) {
    return this.pricing.submitClassroomRateAsTutor(req.user.id, orgId, classroomId, body);
  }

  /** A read: POST only because the rate being considered travels in the body. */
  @Post('tutor-rates/self/classrooms/:classroomId/preview')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  previewOwnClassroomRate(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('classroomId', ParseUUIDPipe) classroomId: string,
    @Body() body: PreviewOwnClassroomRateDto,
  ) {
    return this.pricing.previewClassroomRateAsTutor(
      req.user.id,
      orgId,
      classroomId,
      body,
    );
  }

  @Get('tutor-rates/self')
  @Header('Cache-Control', 'no-store')
  listOwnRates(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: TutorRatesQueryDto,
  ) {
    return this.pricing.listOwnRates(req.user.id, orgId, query.currency, query.asOf);
  }

  @Get('tutors/:tutorProfileId/rates')
  @Header('Cache-Control', 'no-store')
  listTutorRates(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('tutorProfileId', ParseUUIDPipe) tutorProfileId: string,
    @Query() query: TutorRatesQueryDto,
  ) {
    return this.pricing.listTutorRates(
      req.user.id,
      orgId,
      tutorProfileId,
      query.currency,
      query.asOf,
    );
  }

  @Post('family-pricing')
  @Header('Cache-Control', 'no-store')
  publishFamilyPricing(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: PublishFamilyPricingRuleDto,
  ) {
    return this.pricing.publishFamilyPricing(req.user.id, orgId, body);
  }

  @Post('tutors/:tutorProfileId/family-pricing')
  @Header('Cache-Control', 'no-store')
  publishTutorFamilyPricing(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('tutorProfileId', ParseUUIDPipe) tutorProfileId: string,
    @Body() body: PublishFamilyPricingRuleDto,
  ) {
    return this.pricing.publishTutorFamilyPricing(
      req.user.id,
      orgId,
      tutorProfileId,
      body,
    );
  }

  @Post('tutors/:tutorProfileId/family-prices')
  @Header('Cache-Control', 'no-store')
  publishTutorFamilyPrice(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('tutorProfileId', ParseUUIDPipe) tutorProfileId: string,
    @Body() body: PublishTutorFamilyPriceDto,
  ) {
    return this.pricing.publishTutorFamilyPrice(req.user.id, orgId, tutorProfileId, body);
  }

  @Post('tutors/:tutorProfileId/margins')
  @Header('Cache-Control', 'no-store')
  publishTutorMargin(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('tutorProfileId', ParseUUIDPipe) tutorProfileId: string,
    @Body() body: PublishTutorMarginDto,
  ) {
    return this.pricing.publishTutorMargin(req.user.id, orgId, tutorProfileId, body);
  }

  @Post('tutors/:tutorProfileId/pay-currency')
  @Header('Cache-Control', 'no-store')
  setTutorPayCurrency(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('tutorProfileId', ParseUUIDPipe) tutorProfileId: string,
    @Body() body: SetTutorPayCurrencyDto,
  ) {
    return this.pricing.setTutorPayCurrency(req.user.id, orgId, tutorProfileId, body);
  }

  @Get('pay-fx-rates')
  @Header('Cache-Control', 'no-store')
  listPayFxRates(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Query() query: PayFxRatesQueryDto,
  ) {
    return this.pricing.listPayFxRates(req.user.id, orgId, query.month);
  }

  @Post('pay-fx-rates')
  @Header('Cache-Control', 'no-store')
  publishPayFxRate(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: PublishPayFxRateDto,
  ) {
    return this.pricing.publishPayFxRate(req.user.id, orgId, body);
  }

  @Post('tutors/:tutorProfileId/booking-terms')
  @Header('Cache-Control', 'no-store')
  publishTutorBookingTerms(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('tutorProfileId', ParseUUIDPipe) tutorProfileId: string,
    @Body() body: PublishTutorBookingTermsDto,
  ) {
    return this.pricing.publishTutorBookingTerms(
      req.user.id,
      orgId,
      tutorProfileId,
      body,
    );
  }

  @Get('classrooms/:classroomId')
  @Header('Cache-Control', 'no-store')
  getClassroomBilling(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('classroomId', ParseUUIDPipe) classroomId: string,
    @Query() query: ClassroomBillingQueryDto,
  ) {
    return this.pricing.getClassroomBilling(req.user.id, orgId, classroomId, query.asOf);
  }

  @Post('classrooms/:classroomId/overrides')
  @Header('Cache-Control', 'no-store')
  publishClassroomOverride(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('classroomId', ParseUUIDPipe) classroomId: string,
    @Body() body: PublishClassroomOverrideDto,
  ) {
    return this.pricing.publishClassroomOverride(req.user.id, orgId, classroomId, body);
  }

  @Post('rate-bounds')
  @Header('Cache-Control', 'no-store')
  publishRateBounds(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: PublishRateBoundsDto,
  ) {
    return this.pricing.publishRateBounds(req.user.id, orgId, body);
  }
}
