import { Module } from '@nestjs/common';
import { AuthModule } from '@iconicedu/api/modules/auth/auth.module';
import { ManualPaymentProvider } from './manual-payment-provider';
import {
  PaymentProvidersController,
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
} from './stripe/stripe-connect.gateway';
import { StripeApiKeyStore } from './stripe/stripe-api-key-store';
import { StripePaymentProvider } from './stripe/stripe-payment-provider';

/** Organization payment providers: Stripe with the organization's own key, and manual payments (ADR-008, ADR-011, ADR-030). */
@Module({
  imports: [AuthModule],
  controllers: [PaymentProvidersController, StripeAccountWebhookController],
  providers: [
    StripeApiKeyStore,
    {
      // Each organization's own key reaches its account; the platform holds none (ADR-030).
      provide: STRIPE_CONNECT_GATEWAY,
      inject: [StripeApiKeyStore],
      useFactory: (keys: StripeApiKeyStore) => new StripeSdkConnectGateway(keys),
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
