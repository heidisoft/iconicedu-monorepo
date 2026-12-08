/** Ways an organization can accept family payments (REQ-029, ADR-008). */
export const PAYMENT_PROVIDER_KINDS = ['stripe', 'manual'] as const;
export type PaymentProviderKind = (typeof PAYMENT_PROVIDER_KINDS)[number];

export const PAYMENT_PROVIDER_STATUSES = [
  'not_connected',
  'pending',
  'active',
  'restricted',
  'disconnected',
  'disabled',
] as const;
/**
 * - `not_connected`: never set up for this organization.
 * - `pending`: connecting or onboarding is unfinished.
 * - `active`: can take payments.
 * - `restricted`: the provider paused payments until details are fixed.
 * - `disconnected`: the organization revoked access at the provider.
 * - `disabled`: billing staff turned it off here.
 */
export type PaymentProviderStatus = (typeof PAYMENT_PROVIDER_STATUSES)[number];

/** What a provider can do. Screens offer a feature only when it is true. */
export interface PaymentProviderCapabilitiesVM {
  /** The family pays online and the booking confirms without staff. */
  onlineCheckout: boolean;
  /** A card or wallet can be saved for later payments. */
  savedPaymentMethods: boolean;
  /** Saved methods can be charged without the family present (auto top-up, autopay). */
  automaticCharges: boolean;
  /** Refunds go back through the provider; otherwise staff pay them out and record it. */
  providerRefunds: boolean;
}

export interface PaymentProviderVM {
  provider: PaymentProviderKind;
  status: PaymentProviderStatus;
  /** False when the server has no credentials for this provider, so it cannot be connected. */
  available: boolean;
  capabilities: PaymentProviderCapabilitiesVM;
  /** Stripe: whether an existing Stripe account can be linked (Connect OAuth is configured). */
  canLinkExistingAccount: boolean;
  /** Stripe: the connected account id, for support. */
  externalAccountId: string | null;
  connectionMethod: 'created' | 'oauth' | null;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  /** Stripe: requirement codes the organization must still provide. */
  requirementsDue: string[];
  disabledReason: string | null;
  /** Manual: what families see when paying by bank transfer, cash or phone. */
  paymentInstructions: string | null;
  statusSyncedAt: string | null;
  /** Stripe: the platform's fee on each online payment, in basis points (100 = 1%); 0 when none. */
  applicationFeeBasisPoints: number;
}

export interface PaymentProvidersVM {
  providers: PaymentProviderVM[];
}

/** Where the browser goes next to connect a Stripe account. */
export interface StripeConnectRedirectVM {
  url: string;
  method: 'created' | 'oauth';
}
