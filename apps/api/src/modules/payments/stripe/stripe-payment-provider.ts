import { Inject, Injectable, Optional } from '@nestjs/common';
import type { PaymentProviderStatus } from '@iconicedu/shared-types';
import type { PaymentProviderAdapter } from '../payment-provider';
import {
  STRIPE_CONNECT_GATEWAY,
  type StripeConnectAccount,
  type StripeConnectGateway,
} from './stripe-connect.gateway';

/**
 * Card, Link and wallet payments on the organization's own Standard connected
 * account (CON-005). The organization is merchant of record; Stripe handles
 * disputes and identity checks; the platform can take an application fee.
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

  /** Always settable up: with its own key if the platform has no Connect credentials (ADR-011). */
  isAvailable() {
    return Boolean(this.gateway);
  }

  /** Whether the platform can create or link a Connect account. */
  connectAvailable() {
    return Boolean(this.gateway?.platformAvailable);
  }

  canLinkExistingAccount() {
    return Boolean(this.gateway?.platformAvailable && this.gateway.oauthAvailable);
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
