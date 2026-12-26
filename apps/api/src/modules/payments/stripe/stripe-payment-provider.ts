import { Inject, Injectable, Optional } from '@nestjs/common';
import type { PaymentProviderStatus } from '@iconicedu/shared-types';
import type { PaymentProviderAdapter } from '../payment-provider';
import {
  STRIPE_CONNECT_GATEWAY,
  type StripeConnectAccount,
  type StripeConnectGateway,
} from './stripe-connect.gateway';

/**
 * Card, Link and wallet payments on the organization's own Stripe account,
 * reached with its own key (CON-005, ADR-011). The organization is merchant of
 * record; Stripe handles disputes and identity checks; the platform takes no
 * fee (ADR-030).
 */
@Injectable()
export class StripePaymentProvider implements PaymentProviderAdapter {
  readonly kind = 'stripe' as const;
  readonly capabilities = {
    onlineCheckout: true,
    savedPaymentMethods: true,
    automaticCharges: true,
    providerRefunds: true,
  };

  constructor(
    @Optional()
    @Inject(STRIPE_CONNECT_GATEWAY)
    readonly gateway: StripeConnectGateway | null,
  ) {}

  /** The platform needs no Stripe credentials: each organization brings its own key. */
  isAvailable() {
    return Boolean(this.gateway);
  }
}

/**
 * The status a connected account's state implies. Payments are taken only
 * while `active`. Turning a provider off here (`disabled`) is the
 * organization's choice and survives Stripe updates, like a revoked link.
 */
export function stripeAccountStatus(
  account: StripeConnectAccount,
  current: string | null,
): PaymentProviderStatus {
  if (current === 'disabled' || current === 'disconnected') return current;
  if (account.chargesEnabled && account.detailsSubmitted) return 'active';
  if (account.detailsSubmitted || account.disabledReason) return 'restricted';
  return 'pending';
}
