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
  /**
   * Stripe with the organization's own key: whether its publishable key is
   * saved, so families pay on IconicEdu's own page (ADR-030). Connect accounts
   * use the platform's key and need none.
   */
  publishableKeySet?: boolean;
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
  /** `pk_…` from the same account, so families pay on our own page (ADR-030). */
  publishableKey?: string;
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

/**
 * Where a family pays (ADR-030): the form on IconicEdu's own page, or Stripe's
 * hosted page. Both are the same Checkout Session on the academy's account.
 */
export const CHECKOUT_UIS = ['in_page', 'hosted'] as const;
export type CheckoutUi = (typeof CHECKOUT_UIS)[number];

/**
 * How to open a payment or card setup. The API answers `redirect` whenever the
 * form can't load on our page (no publishable key, or the client asked for the
 * hosted page), so a client always handles both.
 */
export type CheckoutStartVM =
  | { kind: 'redirect'; url: string }
  | {
      kind: 'in_page';
      sessionId: string;
      /** Opens this one session's form. Never log it or put it in a query string. */
      clientSecret: string;
      /** The academy's own key, or the platform's for a Connect account. */
      publishableKey: string;
      /** The Connect account the session is on; null with the academy's own key. */
      stripeAccount: string | null;
    };

/**
 * Where a payment or card setup started on our own page stands (ADR-030): the
 * page shows "Confirming…" until the API settles it from Stripe's webhook,
 * never on the form's word alone.
 */
export interface CheckoutStateVM {
  kind: 'booking' | 'payment' | 'card';
  state: 'pending' | 'settled' | 'failed' | 'expired';
  /** Booking only, once settled: booked, or kept as credit because the time was gone. */
  bookingOutcome: 'confirmed' | 'credit_only' | null;
}

/** Saves an own-key academy's publishable key, so families pay on our own page. */
export interface SetStripePublishableKeyPayload {
  /** `pk_live_…` or `pk_test_…`, matching the secret key's mode; null removes it. */
  publishableKey: string | null;
  reason: string;
}

const PAY_PAGE_FIELDS = {
  session: 'sessionId',
  secret: 'clientSecret',
  key: 'publishableKey',
  account: 'stripeAccount',
} as const;

/**
 * Where the pay page hands back after paying: an app's own link (its custom
 * scheme), never a web address, so the page can't be used to send anyone to
 * another site.
 */
export function isAppReturnUrl(value: string) {
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(value)?.[1]?.toLowerCase();
  return Boolean(
    scheme && !['http', 'https', 'javascript', 'data', 'file', 'blob'].includes(scheme),
  );
}

/**
 * The web path that shows an in-page session's form on its own, for the mobile
 * app's in-app browser (ADR-030). The values go in the fragment, which the
 * browser never sends to a server, as Stripe's own hosted links do. The page
 * needs no sign-in: the client secret opens this one session only.
 */
export function payPagePath(
  start: Extract<CheckoutStartVM, { kind: 'in_page' }>,
  options: { returnUrl?: string; purpose?: 'payment' | 'card' } = {},
) {
  const params = new URLSearchParams();
  for (const [field, key] of Object.entries(PAY_PAGE_FIELDS)) {
    const value = start[key];
    if (value) params.set(field, value);
  }
  if (options.returnUrl && isAppReturnUrl(options.returnUrl))
    params.set('return', options.returnUrl);
  if (options.purpose === 'card') params.set('purpose', 'card');
  return `/pay#${params.toString()}`;
}

export interface PayPageFragment {
  checkout: Extract<CheckoutStartVM, { kind: 'in_page' }>;
  /** The app link to open once paid; null when the page was opened without one. */
  returnUrl: string | null;
  /** Saving a card charges nothing, and the page says so. */
  purpose: 'payment' | 'card';
}

/** Reads a pay page fragment back; null when it isn't a complete in-page session. */
export function readPayPageFragment(fragment: string): PayPageFragment | null {
  const params = new URLSearchParams(fragment.replace(/^#/, ''));
  const sessionId = params.get('session');
  const clientSecret = params.get('secret');
  const publishableKey = params.get('key');
  const stripeAccount = params.get('account');
  const returnUrl = params.get('return');
  if (
    !sessionId?.startsWith('cs_') ||
    !clientSecret ||
    !/^pk_(live|test)_[A-Za-z0-9]+$/.test(publishableKey ?? '') ||
    (stripeAccount !== null && !/^acct_[A-Za-z0-9]+$/.test(stripeAccount))
  )
    return null;
  return {
    checkout: {
      kind: 'in_page',
      sessionId,
      clientSecret,
      publishableKey: publishableKey!,
      stripeAccount,
    },
    returnUrl: returnUrl && isAppReturnUrl(returnUrl) ? returnUrl : null,
    purpose: params.get('purpose') === 'card' ? 'card' : 'payment',
  };
}
