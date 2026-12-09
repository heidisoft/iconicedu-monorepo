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
  BillingAdjustmentsService,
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

/** Staff billing settings screen: overview, discounts, tax and receipt identity (TASK-027). */
@Controller('billing/:orgId')
@UseGuards(AuthGuard)
export class BillingAdjustmentsController {
  constructor(
    private readonly adjustments: BillingAdjustmentsService,
    private readonly stripeTax: StripeTaxRateService,
  ) {}

  @Get('settings/overview')
  @Header('Cache-Control', 'no-store')
  overview(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
  ) {
    return this.adjustments.overview(req.user.id, orgId);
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
