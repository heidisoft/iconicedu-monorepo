import { Module } from '@nestjs/common';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { ManualPaymentProvider } from './manual-payment-provider';
import {
  PaymentProvidersController,
  StripeWebhookController,
} from './payment-providers.controller';
import { PaymentProvidersService } from './payment-providers.service';
import {
  FamilyPaymentObservers,
  PaidCheckoutObservers,
  RefundUpdateObservers,
} from './paid-checkout-observers';
import {
  STRIPE_CONNECT_GATEWAY,
  StripeSdkConnectGateway,
  stripeConnectConfigFromEnv,
} from './stripe/stripe-connect.gateway';
import { StripePaymentProvider } from './stripe/stripe-payment-provider';

/** Organization payment providers: Stripe Connect and manual payments (ADR-008). */
@Module({
  imports: [AuthModule],
  controllers: [PaymentProvidersController, StripeWebhookController],
  providers: [
    {
      // Null without STRIPE_SECRET_KEY: the API still boots and Stripe shows as unavailable.
      provide: STRIPE_CONNECT_GATEWAY,
      useFactory: () => {
        const config = stripeConnectConfigFromEnv();
        return config ? new StripeSdkConnectGateway(config) : null;
      },
    },
    StripePaymentProvider,
    ManualPaymentProvider,
    PaymentProvidersService,
    PaidCheckoutObservers,
    RefundUpdateObservers,
    FamilyPaymentObservers,
  ],
  exports: [
    PaymentProvidersService,
    StripePaymentProvider,
    ManualPaymentProvider,
    PaidCheckoutObservers,
    RefundUpdateObservers,
    FamilyPaymentObservers,
  ],
})
export class PaymentProvidersModule {}
