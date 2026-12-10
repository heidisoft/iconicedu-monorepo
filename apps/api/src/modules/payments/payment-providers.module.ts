import { Module } from '@nestjs/common';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { ManualPaymentProvider } from './manual-payment-provider';
import {
  PaymentProvidersController,
  StripeWebhookController,
  StripeAccountWebhookController,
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
import { StripeApiKeyStore } from './stripe/stripe-api-key-store';
import { StripePaymentProvider } from './stripe/stripe-payment-provider';

/** Organization payment providers: Stripe (Connect or own key) and manual payments (ADR-008, ADR-011). */
@Module({
  imports: [AuthModule],
  controllers: [
    PaymentProvidersController,
    StripeWebhookController,
    StripeAccountWebhookController,
  ],
  providers: [
    StripeApiKeyStore,
    {
      // Always present: without STRIPE_SECRET_KEY, Connect onboarding is off but an
      // organization can still connect with its own key (ADR-011).
      provide: STRIPE_CONNECT_GATEWAY,
      inject: [StripeApiKeyStore],
      useFactory: (keys: StripeApiKeyStore) =>
        new StripeSdkConnectGateway(stripeConnectConfigFromEnv(), keys),
    },
    StripePaymentProvider,
    ManualPaymentProvider,
    PaymentProvidersService,
    PaidCheckoutObservers,
    RefundUpdateObservers,
    FamilyPaymentObservers,
  ],
  exports: [
    StripeApiKeyStore,
    PaymentProvidersService,
    StripePaymentProvider,
    ManualPaymentProvider,
    PaidCheckoutObservers,
    RefundUpdateObservers,
    FamilyPaymentObservers,
  ],
})
export class PaymentProvidersModule {}
