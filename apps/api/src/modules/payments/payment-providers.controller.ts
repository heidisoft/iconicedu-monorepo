import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import {
  IsBoolean,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
} from 'class-validator';
import type { AuthenticatedRequest } from '@iconicedu/api/lib/http/authenticated-request';
import { AuthGuard } from '@iconicedu/api/modules/auth/auth.guard';
import { MAX_PAYMENT_INSTRUCTIONS_LENGTH } from './manual-payment-provider';
import { PaymentProvidersService } from './payment-providers.service';
import { StripePaymentProvider } from './stripe/stripe-payment-provider';

class ReasonDto {
  @IsString()
  @Length(1, 500)
  @Matches(/\S/)
  reason!: string;
}

class StripeOnboardingDto {
  /** Web app path Stripe returns to when onboarding ends. */
  @IsString() @Length(1, 300) returnPath!: string;
  /** Web app path Stripe sends staff to when the link has expired. */
  @IsString() @Length(1, 300) refreshPath!: string;
  /** Two-letter country of the organization's business, if known before onboarding. */
  @IsOptional() @Matches(/^[A-Z]{2}$/) country?: string;
}

class StripeOAuthCompleteDto {
  @IsString() @Length(1, 500) code!: string;
  @IsString() @Length(20, 200) state!: string;
}

class StripeApiKeyDto extends ReasonDto {
  /** The organization's secret (sk_) or restricted (rk_) key. Never logged or returned. */
  @IsString() @Length(20, 260) apiKey!: string;
  @IsOptional() @IsString() @MaxLength(500) webhookUrl?: string;
  @IsOptional() @IsString() @MaxLength(220) webhookSecret?: string;
  /** The same account's publishable key (pk_), for the payment form on our page (ADR-030). */
  @IsOptional() @IsString() @MaxLength(260) publishableKey?: string;
}

class StripePublishableKeyDto extends ReasonDto {
  /** pk_live_ or pk_test_; null removes it. */
  @IsOptional() @IsString() @MaxLength(260) publishableKey!: string | null;
}

class ToggleProviderDto extends ReasonDto {
  @IsBoolean() enabled!: boolean;
}

class ManualProviderDto extends ToggleProviderDto {
  @IsOptional()
  @IsString()
  @MaxLength(MAX_PAYMENT_INSTRUCTIONS_LENGTH)
  paymentInstructions?: string;
}

/** Billing staff: the organization's payment providers (TASK-026, REQ-029). */
@Controller('billing/:orgId/payment-providers')
@UseGuards(AuthGuard)
export class PaymentProvidersController {
  constructor(private readonly providers: PaymentProvidersService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@Req() req: AuthenticatedRequest, @Param('orgId', ParseUUIDPipe) orgId: string) {
    return this.providers.list(req.user.id, orgId);
  }

  @Post('stripe/onboarding')
  @Header('Cache-Control', 'no-store')
  startStripeOnboarding(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: StripeOnboardingDto,
  ) {
    return this.providers.startStripeOnboarding(req.user.id, orgId, body);
  }

  @Post('stripe/oauth')
  @Header('Cache-Control', 'no-store')
  startStripeOAuth(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
  ) {
    return this.providers.startStripeOAuth(req.user.id, orgId);
  }

  @Post('stripe/oauth/complete')
  @Header('Cache-Control', 'no-store')
  completeStripeOAuth(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: StripeOAuthCompleteDto,
  ) {
    return this.providers.completeStripeOAuth(req.user.id, orgId, body);
  }

  @Post('stripe/refresh')
  @Header('Cache-Control', 'no-store')
  refreshStripe(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
  ) {
    return this.providers.refreshStripe(req.user.id, orgId);
  }

  @Put('stripe/enabled')
  @Header('Cache-Control', 'no-store')
  setStripeEnabled(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: ToggleProviderDto,
  ) {
    return this.providers.setStripeEnabled(req.user.id, orgId, body);
  }

  /** Self-serve: connect with the organization's own Stripe key (ADR-011). */
  @Put('stripe/api-key')
  @Header('Cache-Control', 'no-store')
  connectStripeApiKey(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: StripeApiKeyDto,
  ) {
    return this.providers.connectStripeApiKey(req.user.id, orgId, body);
  }

  /** Own key: save or clear the publishable key the payment form loads with (ADR-030). */
  @Put('stripe/publishable-key')
  @Header('Cache-Control', 'no-store')
  setStripePublishableKey(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: StripePublishableKeyDto,
  ) {
    return this.providers.setStripePublishableKey(req.user.id, orgId, {
      publishableKey: body.publishableKey ?? null,
      reason: body.reason,
    });
  }

  /** A session staff mount to check the payment form loads (ADR-030 TASK-020). */
  @Post('stripe/test-form')
  @Header('Cache-Control', 'no-store')
  testPaymentForm(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
  ) {
    return this.providers.testPaymentForm(req.user.id, orgId);
  }

  @Post('stripe/api-key/remove')
  @Header('Cache-Control', 'no-store')
  removeStripeApiKey(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: ReasonDto,
  ) {
    return this.providers.removeStripeApiKey(req.user.id, orgId, body);
  }

  @Put('manual')
  @Header('Cache-Control', 'no-store')
  configureManual(
    @Req() req: AuthenticatedRequest,
    @Param('orgId', ParseUUIDPipe) orgId: string,
    @Body() body: ManualProviderDto,
  ) {
    return this.providers.configureManual(req.user.id, orgId, body);
  }
}

/**
 * Stripe Connect webhooks. Public: the Stripe signature over the raw body is
 * the authentication, so the body must be the exact bytes Stripe sent.
 */
@Controller('webhooks/stripe')
export class StripeWebhookController {
  constructor(
    private readonly providers: PaymentProvidersService,
    private readonly stripe: StripePaymentProvider,
  ) {}

  @Post('connect')
  @HttpCode(200)
  async connect(
    @Req() req: { rawBody?: Buffer },
    @Headers('stripe-signature') signature: string | undefined,
  ) {
    const gateway = this.stripe.gateway;
    if (!gateway?.platformAvailable)
      throw new ServiceUnavailableException('Stripe is not configured.');
    if (!signature || !req.rawBody)
      throw new BadRequestException('Missing Stripe signature');
    let event;
    try {
      event = gateway.verifyEvent(req.rawBody, signature);
    } catch {
      throw new BadRequestException('Invalid Stripe signature');
    }
    await this.providers.handleStripeEvent(event);
    return { received: true };
  }
}

/** Own-account Stripe webhooks, under the organization's URL slug (ADR-011). */
@Controller()
export class StripeAccountWebhookController {
  constructor(private readonly providers: PaymentProvidersService) {}

  /**
   * Webhooks from an organization's own Stripe account, signed with its own
   * secret (ADR-011), at `/:orgRef/webhooks/stripe/accounts`. `:orgRef` is the organization's URL slug or its id.
   */
  @Post(':orgRef/webhooks/stripe/accounts')
  @HttpCode(200)
  async account(
    @Param('orgRef') orgRef: string,
    @Req() req: { rawBody?: Buffer },
    @Headers('stripe-signature') signature: string | undefined,
  ) {
    if (!signature || !req.rawBody)
      throw new BadRequestException('Missing Stripe signature');
    if (!/^[A-Za-z0-9-]{1,64}$/.test(orgRef))
      throw new BadRequestException('Unknown organization');
    await this.providers.handleAccountWebhook(orgRef, req.rawBody, signature);
    return { received: true };
  }
}
