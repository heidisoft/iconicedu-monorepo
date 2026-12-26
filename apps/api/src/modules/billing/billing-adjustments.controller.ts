import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  IsBoolean,
  IsEmail,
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
  StripeTaxRateService,
  type StripeTaxSyncSubmission,
} from './stripe-tax-rate.service';
import {
  AUTOMATIC_OFFER_SCOPES,
  AUTOMATIC_OFFER_TYPES,
  OFFER_COMBINATION_MODES,
  MAX_CARD_FEE_RATE_BASIS_POINTS,
  type AutomaticOfferPayload,
  type PublishCardFeeSettingPayload,
  type OfferCombinationPayload,
} from '@iconicedu/shared-types';
import { AutomaticOffersService } from './automatic-offers.service';
import {
  BillingAdjustmentsService,
  currentAndScheduled,
  type DiscountSubmission,
  type ReceiptIdentitySubmission,
  type TaxRateSubmission,
} from './billing-adjustments.service';

class EffectiveDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  effectiveFrom!: string;

  @IsString()
  @Length(1, 500)
  @Matches(/\S/)
  reason!: string;
}

class PublishDiscountDto extends EffectiveDto implements DiscountSubmission {
  @IsIn(['organization', 'subject', 'classroom', 'family'])
  scope!: DiscountSubmission['scope'];

  @IsOptional() @IsUUID() scopeId?: string;
  @Matches(/^[A-Z]{3}$/) currency!: string;
  @IsIn(['fixed', 'percentage']) unit!: DiscountSubmission['unit'];
  @IsInt() @Min(0) @Max(2_147_483_647) amount!: number;
  @IsOptional() @IsString() @Length(1, 60) @Matches(/\S/) label?: string;
}

class PublishTaxRateDto extends EffectiveDto implements TaxRateSubmission {
  @Matches(/^[A-Z]{3}$/) currency!: string;
  @IsInt() @Min(0) @Max(10_000) basisPoints!: number;
  @IsBoolean() inclusive!: boolean;
  @IsString() @Length(1, 60) @Matches(/\S/) label!: string;
}

class PublishCardFeeDto extends EffectiveDto implements PublishCardFeeSettingPayload {
  @Matches(/^[A-Z]{3}$/) currency!: string;
  @IsBoolean() enabled!: boolean;
  @IsInt() @Min(0) @Max(MAX_CARD_FEE_RATE_BASIS_POINTS) rateBasisPoints!: number;
  @IsInt() @Min(0) @Max(100_000) fixedMinor!: number;
}

class SyncStripeTaxDto extends EffectiveDto implements StripeTaxSyncSubmission {
  @Matches(/^[A-Z]{3}$/) currency!: string;
  @IsBoolean() inclusive!: boolean;
}

class PublishReceiptIdentityDto
  extends EffectiveDto
  implements ReceiptIdentitySubmission
{
  @IsString() @Length(1, 200) @Matches(/\S/) legalName!: string;
  @IsString() @Length(1, 500) @Matches(/\S/) address!: string;
  @IsOptional() @IsString() @Length(1, 64) taxId?: string;
  @IsEmail() supportEmail!: string;
  @IsOptional() @IsString() @Length(1, 2000) @Matches(/^https:\/\//) logoUrl?: string;
}

class PublishAutomaticOfferDto extends EffectiveDto implements AutomaticOfferPayload {
  @IsIn(AUTOMATIC_OFFER_TYPES) offerType!: AutomaticOfferPayload['offerType'];
  @IsIn(AUTOMATIC_OFFER_SCOPES) scope!: AutomaticOfferPayload['scope'];
  @IsOptional() @IsUUID() subjectId?: string;
  @IsOptional() @IsUUID() tutorProfileId?: string;
  @IsOptional() @IsUUID() classroomId?: string;
  @IsBoolean() enabled!: boolean;
  @IsInt() @Min(1) @Max(60) minCount!: number;
  @IsOptional() @IsInt() @Min(1) @Max(100_000_000) minAmountMinor?: number;
  @IsInt() @Min(1) @Max(10_000) basisPoints!: number;
  @IsString() @Length(1, 80) @Matches(/\S/) label!: string;
}

class PublishOfferCombinationDto extends EffectiveDto implements OfferCombinationPayload {
  @IsIn(OFFER_COMBINATION_MODES) mode!: OfferCombinationPayload['mode'];
  @IsInt() @Min(1) @Max(10_000) capBasisPoints!: number;
}

/** Staff billing settings screen: overview, discounts, tax and receipt identity (TASK-027). */
@Controller('billing/:orgId')
@UseGuards(AuthGuard)
export class BillingAdjustmentsController {
  constructor(
    private readonly adjustments: BillingAdjustmentsService,
    private readonly stripeTax: StripeTaxRateService,
    private readonly offers: AutomaticOffersService,
  ) {}

  @Get('settings/overview')
  @Header('Cache-Control', 'no-store')
  async overview(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
  ) {
    // The overview checks access first; the offer parts read only after it.
    const overview = await this.adjustments.overview(req.user.id, orgId);
    const parts = await this.offers.overviewParts(orgId);
    return {
      ...overview,
      tutors: parts.tutors,
      classrooms: parts.classrooms,
      automaticOffers: currentAndScheduled(
        parts.offers,
        (row) =>
          [row.offerType, row.scope, row.subjectId, row.tutorProfileId, row.classroomId]
            .map((part) => part ?? '')
            .join('|'),
        overview.today,
      ),
      offerCombinations: currentAndScheduled(
        parts.combinations,
        () => 'combination',
        overview.today,
      ),
    };
  }

  /** ADR-023: an automatic offer rule for one type and scope. */
  @Post('pricing/offers')
  @Header('Cache-Control', 'no-store')
  publishOffer(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: PublishAutomaticOfferDto,
  ) {
    return this.offers.publishOffer(req.user.id, orgId, body);
  }

  @Post('pricing/offer-combination')
  @Header('Cache-Control', 'no-store')
  publishOfferCombination(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: PublishOfferCombinationDto,
  ) {
    return this.offers.publishCombination(req.user.id, orgId, body);
  }

  @Post('pricing/discounts')
  @Header('Cache-Control', 'no-store')
  publishDiscount(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: PublishDiscountDto,
  ) {
    return this.adjustments.publishDiscount(req.user.id, orgId, body);
  }

  @Post('pricing/tax')
  @Header('Cache-Control', 'no-store')
  publishTaxRate(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: PublishTaxRateDto,
  ) {
    return this.adjustments.publishTaxRate(req.user.id, orgId, body);
  }

  /** ADR-035 phase 2: the card processing fee passed on to families. */
  @Post('pricing/card-fee')
  @Header('Cache-Control', 'no-store')
  publishCardFee(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: PublishCardFeeDto,
  ) {
    return this.adjustments.publishCardFee(req.user.id, orgId, body);
  }

  /** ADR-009: publishes the tax rate Stripe Tax calculates for the organization. */
  @Post('pricing/tax/stripe-sync')
  @Header('Cache-Control', 'no-store')
  syncStripeTax(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: SyncStripeTaxDto,
  ) {
    return this.stripeTax.sync(req.user.id, orgId, body);
  }

  @Post('settings/receipt-identity')
  @Header('Cache-Control', 'no-store')
  publishReceiptIdentity(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: PublishReceiptIdentityDto,
  ) {
    return this.adjustments.publishReceiptIdentity(req.user.id, orgId, body);
  }
}
