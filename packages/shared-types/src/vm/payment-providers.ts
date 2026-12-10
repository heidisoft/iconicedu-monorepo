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
  /**
   * False when this provider cannot be set up at all. Stripe is always
   * available: an organization can connect with its own API key even when the
   * platform has no Stripe Connect credentials.
   */
  available: boolean;
  /** Stripe: whether the platform can create or link a Connect account (platform keys configured). */
  connectAvailable?: boolean;
  capabilities: PaymentProviderCapabilitiesVM;
  /** Stripe: whether an existing Stripe account can be linked (Connect OAuth is configured). */
  canLinkExistingAccount: boolean;
  /** Stripe: the connected account id, for support. */
  externalAccountId: string | null;
  connectionMethod: 'created' | 'oauth' | 'api_key' | null;
  /** Stripe with the organization's own key: a masked hint such as `rk_live_…a1b2`. */
  apiKeyHint?: string | null;
  /** Stripe with the organization's own key: false in test mode. */
  livemode?: boolean | null;
  /** Stripe with the organization's own key: the API created the webhook on their account. */
  webhookManaged?: boolean;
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

/**
 * Connect Stripe with the organization's own secret (`sk_`) or restricted
 * (`rk_`) key. The API needs either a webhook URL it can register on the
 * account, or a signing secret staff created themselves.
 */
export interface ConnectStripeApiKeyPayload {
  apiKey: string;
  /** https URL of `/:orgSlug/webhooks/stripe/accounts` on the API, to register automatically. */
  webhookUrl?: string;
  /** `whsec_…` from the Stripe Dashboard or `stripe listen`, when the API cannot register it. */
  webhookSecret?: string;
  reason: string;
}

/** The webhook events an organization's own Stripe account must send. */
export const STRIPE_API_KEY_WEBHOOK_EVENTS = [
  'account.updated',
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'payment_intent.succeeded',
  'payment_intent.payment_failed',
  'refund.created',
  'refund.updated',
  'refund.failed',
  'charge.refund.updated',
] as const;

/**
 * The API path an organization's own Stripe account sends webhooks to. It uses
 * the organization's URL slug, like the app's own pages; the API also accepts
 * the organization id. Changing the slug means saving the key again so the
 * registered webhook follows.
 */
export function stripeAccountWebhookPath(orgSlug: string) {
  return `/${encodeURIComponent(orgSlug)}/webhooks/stripe/accounts`;
}

/** Where the browser goes next to connect a Stripe account. */
export interface StripeConnectRedirectVM {
  url: string;
  method: 'created' | 'oauth';
}
