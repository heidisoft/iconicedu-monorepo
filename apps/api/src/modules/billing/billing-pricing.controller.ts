import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsBoolean,
  IsInt,
  IsObject,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import type {
  FamilyPricingMethod,
  PublishClassroomPricesPayload,
  PublishFamilyPricingRulePayload,
  PublishPayFxRatePayload,
  SetTutorPayCurrencyPayload,
} from '@iconicedu/shared-types';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import {
  BillingPricingService,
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

class PublishRateBoundsDto extends EffectivePricingDto {
  /** Leave out for the academy's own range (ADR-043 §2). */
  @ValidateIf((_, value) => value !== undefined)
  @IsUUID()
  subjectId?: string;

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
    'organization_rate',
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

class ClassroomPriceAmountDto {
  @Matches(/^[A-Z]{3}$/)
  currency!: string;

  @IsInt()
  @Min(0)
  @Max(2_147_483_647)
  amountMinor!: number;
}

/** ADR-042 §2: the tutor's pay and the family's price in a class, saved together. */
class PublishClassroomPricesDto
  extends ApproveTutorRateDto
  implements PublishClassroomPricesPayload
{
  @ValidateIf((_, value) => value !== undefined)
  @IsUUID()
  learnerProfileId?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => ClassroomPriceAmountDto)
  tutorPay?: ClassroomPriceAmountDto;

  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => ClassroomPriceAmountDto)
  familyPrices?: ClassroomPriceAmountDto[];

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  effectiveFrom!: string;
}

/** ADR-035: a family pricing rule for the academy or a subject. */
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

  @Post('defaults')
  @Header('Cache-Control', 'no-store')
  publishDefault(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: PublishPricingDefaultDto,
  ) {
    return this.pricing.publishDefault(req.user.id, orgId, body);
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

  @Post('classrooms/:classroomId/prices')
  @Header('Cache-Control', 'no-store')
  publishClassroomPrices(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Param('classroomId', ParseUUIDPipe) classroomId: string,
    @Body() body: PublishClassroomPricesDto,
  ) {
    return this.pricing.publishClassroomPrices(req.user.id, orgId, classroomId, body);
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
