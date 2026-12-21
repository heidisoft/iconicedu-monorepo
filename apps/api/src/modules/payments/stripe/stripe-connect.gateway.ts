import { createHash } from 'node:crypto';
import Stripe from 'stripe';
import type { CheckoutUi } from '@iconicedu/shared-types';
import { formatMinorPlain } from '@iconicedu/utils';
import {
  STRIPE_TAX_REFERENCE_MINOR,
  type StripeTaxCalculationResult,
} from './stripe-tax-rate';

/**
 * How a charge was priced, shown to the family on Stripe's payment page and
 * receipt and kept on the payment in the Dashboard (ADR-009). Discounts and
 * tax are decided by the API; Stripe only displays them.
 */
export interface StripePriceBreakdown {
  /** Discounts applied, by label, in minor units. */
  discounts: Array<{ label: string; amountMinor: number }>;
  /** Tax included in the amount charged. */
  taxMinor: number;
  taxLabel: string | null;
  /** Family credit already on hand that reduced this charge. */
  creditAppliedMinor?: number;
}

/** The organization's Stripe Tax settings that a rate calculation needs (ADR-009). */
export interface StripeTaxSettings {
  /** 'active' once Stripe Tax can calculate; 'pending' while settings are missing. */
  status: string;
  headOffice: {
    country: string;
    line1: string | null;
    line2: string | null;
    city: string | null;
    state: string | null;
    postalCode: string | null;
  } | null;
}

function money(currency: string, minor: number) {
  return formatMinorPlain(minor, currency);
}

/**
 * One line describing a breakdown, such as "Includes Sibling discount −USD 5.00
 * · GST USD 9.00". Null when there is nothing to show. Stripe caps a product
 * description, so very long lists are cut.
 */
export function describePriceBreakdown(
  currency: string,
  breakdown: StripePriceBreakdown | undefined,
): string | null {
  if (!breakdown) return null;
  const parts = [
    ...breakdown.discounts
      .filter((item) => item.amountMinor > 0)
      .map((item) => `${item.label} −${money(currency, item.amountMinor)}`),
    ...(breakdown.taxMinor > 0
      ? [`${breakdown.taxLabel ?? 'Tax'} ${money(currency, breakdown.taxMinor)}`]
      : []),
    ...(breakdown.creditAppliedMinor
      ? [`Credit applied −${money(currency, breakdown.creditAppliedMinor)}`]
      : []),
  ];
  if (!parts.length) return null;
  const text = `Includes ${parts.join(' · ')}`;
  return text.length > 500 ? `${text.slice(0, 499)}…` : text;
}

/** Breakdown totals as Stripe metadata, so the Dashboard and exports carry them. */
export function priceBreakdownMetadata(
  breakdown: StripePriceBreakdown | undefined,
): Record<string, string> {
  if (!breakdown) return {};
  const discountMinor = breakdown.discounts.reduce(
    (total, item) => total + item.amountMinor,
    0,
  );
  return {
    ...(discountMinor > 0 ? { discount_minor: String(discountMinor) } : {}),
    ...(breakdown.taxMinor > 0
      ? {
          tax_minor: String(breakdown.taxMinor),
          tax_label: (breakdown.taxLabel ?? 'Tax').slice(0, 450),
        }
      : {}),
    ...(breakdown.creditAppliedMinor
      ? { credit_applied_minor: String(breakdown.creditAppliedMinor) }
      : {}),
  };
}

export type { CheckoutUi };

/** A Checkout Session as a client opens it: a link to the hosted page, or the form's secret. */
export interface CheckoutSessionHandle {
  id: string;
  url: string | null;
  clientSecret: string | null;
}

/**
 * Where a session sends the family. The form on our own page returns to the
 * success address after paying, as the hosted page does, so the pages that
 * wait for the webhook serve both; going back is closing the form.
 */
export function checkoutUiParams(
  ui: CheckoutUi | undefined,
  urls: { successUrl: string; cancelUrl: string },
) {
  return ui === 'in_page'
    ? { ui_mode: 'elements' as const, return_url: urls.successUrl }
    : { success_url: urls.successUrl, cancel_url: urls.cancelUrl };
}

/** The session as a handle, refusing one that Stripe returned without what its UI needs. */
export function checkoutSessionHandle(
  session: { id: string; url?: string | null; client_secret?: string | null },
  ui: CheckoutUi | undefined,
): CheckoutSessionHandle {
  const url = session.url ?? null;
  const clientSecret = session.client_secret ?? null;
  if (ui === 'in_page' ? !clientSecret : !url)
    throw new Error('Stripe returned a checkout session without a way to open it');
  return { id: session.id, url, clientSecret };
}

/** An idempotency key that differs by UI, so a hosted and an in-page session never collide. */
function uiKey(key: string, ui: CheckoutUi | undefined) {
  return ui === 'in_page' ? `${key}:in-page` : key;
}

export interface BookingCheckoutSessionInput {
  attemptId: string;
  accountId: string;
  /** The family's Stripe customer on the organization's account; created by Checkout when absent. */
  customerId?: string;
  /** Fills in a first-time payer's email, so they don't type it again. */
  customerEmail?: string;
  amountMinor: number;
  currency: string;
  /** Where Stripe's hosted page sends the family after paying. */
  successUrl: string;
  /** Where Stripe's hosted page sends the family who goes back. Unused in page. */
  cancelUrl: string;
  /** Hosted page, or the form on our own page (ADR-030). Default hosted. */
  ui?: CheckoutUi;
  expiresAt: Date;
  /** Discounts and tax shown on the payment page (ADR-009). */
  breakdown?: StripePriceBreakdown;
  /** Let Stripe show and charge the family's local currency (Adaptive Pricing). */
  adaptivePricing?: boolean;
  /**
   * The pending card row this payment also saves for autopay. Set only with the
   * guardian's consent; the paid session then reports the card as saved.
   */
  saveCardMethodId?: string;
  /** The expired session this one replaces, so Stripe does not replay it. */
  replacesSessionId?: string;
}

/** What the platform needs to know about an organization's connected account. */
export interface StripeConnectAccount {
  id: string;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  detailsSubmitted: boolean;
  requirementsDue: string[];
  disabledReason: string | null;
}

/** A verified webhook event, reduced to what the platform acts on. */
export interface StripeConnectEvent {
  id: string;
  type: string;
  /** The connected account the event concerns. */
  accountId: string | null;
  paidBookingCheckout?: PaidBookingCheckout;
  refundUpdate?: ProviderRefundUpdate;
  familyPayment?: FamilyPaymentEvent;
  savedPaymentMethod?: SavedPaymentMethodEvent;
}

/** A family payment's result: Checkout or an automatic charge (TASK-011, TASK-013). */
export type FamilyPaymentEvent =
  | {
      outcome: 'paid';
      paymentId: string;
      paymentIntentId: string;
      amountMinor: number;
      currency: string;
      customerId: string | null;
    }
  | { outcome: 'failed'; paymentId: string; paymentIntentId: string; reason: string };

/** A setup session, or a booking payment that also saves the card, finished. */
export type SavedPaymentMethodEvent = {
  methodId: string;
  setupSessionId: string;
} & ({ setupIntentId: string } | { paymentIntentId: string });

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function familyPaymentEvent(event: Stripe.Event): FamilyPaymentEvent | undefined {
  if (!event.account) return;
  if (
    event.type === 'checkout.session.completed' ||
    event.type === 'checkout.session.async_payment_succeeded'
  ) {
    const session = event.data.object;
    const paymentId = session.metadata?.family_payment_id;
    if (
      session.mode !== 'payment' ||
      session.payment_status !== 'paid' ||
      !paymentId ||
      !UUID.test(paymentId) ||
      session.client_reference_id !== paymentId ||
      typeof session.payment_intent !== 'string' ||
      typeof session.amount_total !== 'number' ||
      !Number.isSafeInteger(session.amount_total) ||
      session.amount_total <= 0 ||
      !session.currency
    )
      return;
    return {
      outcome: 'paid',
      paymentId,
      paymentIntentId: session.payment_intent,
      amountMinor: session.amount_total,
      currency: session.currency.toUpperCase(),
      customerId: typeof session.customer === 'string' ? session.customer : null,
    };
  }
  if (
    event.type === 'payment_intent.succeeded' ||
    event.type === 'payment_intent.payment_failed'
  ) {
    const intent = event.data.object;
    const paymentId = intent.metadata?.family_payment_id;
    // Only automatic charges are reported by payment intent; Checkout reports by session.
    if (!paymentId || !UUID.test(paymentId) || intent.metadata?.origin !== 'autopay')
      return;
    if (event.type === 'payment_intent.payment_failed')
      return {
        outcome: 'failed',
        paymentId,
        paymentIntentId: intent.id,
        reason: intent.last_payment_error?.message ?? 'The payment failed',
      };
    if (!Number.isSafeInteger(intent.amount_received) || intent.amount_received <= 0)
      return;
    return {
      outcome: 'paid',
      paymentId,
      paymentIntentId: intent.id,
      amountMinor: intent.amount_received,
      currency: intent.currency.toUpperCase(),
      customerId: typeof intent.customer === 'string' ? intent.customer : null,
    };
  }
}

export function savedPaymentMethodEvent(
  event: Stripe.Event,
): SavedPaymentMethodEvent | undefined {
  if (!event.account || event.type !== 'checkout.session.completed') return;
  const session = event.data.object;
  const methodId = session.metadata?.family_payment_method_id;
  if (!methodId || !UUID.test(methodId)) return;
  if (
    session.mode === 'payment' &&
    session.payment_status === 'paid' &&
    typeof session.payment_intent === 'string'
  )
    return {
      methodId,
      setupSessionId: session.id,
      paymentIntentId: session.payment_intent,
    };
  if (session.mode !== 'setup' || typeof session.setup_intent !== 'string') return;
  return { methodId, setupSessionId: session.id, setupIntentId: session.setup_intent };
}

export interface FamilyCheckoutInput {
  paymentId: string;
  accountId: string;
  customerId?: string;
  amountMinor: number;
  currency: string;
  description: string;
  successUrl: string;
  cancelUrl: string;
  ui?: CheckoutUi;
  /**
   * One payment-page line per bill or lesson paid (ADR-009). Used only when the
   * lines add up to `amountMinor` exactly; otherwise one line shows the total.
   */
  lines?: Array<{ name: string; amountMinor: number }>;
  /** Let Stripe show and charge the family's local currency (Adaptive Pricing). */
  adaptivePricing?: boolean;
}

/** Checkout line items for a family payment: the itemized lines when they add up, else one. */
export function familyCheckoutLines(input: FamilyCheckoutInput) {
  const currency = input.currency.toLowerCase();
  const lines = input.lines ?? [];
  const itemized =
    lines.length > 1 &&
    lines.length <= 100 &&
    lines.every(
      (line) => Number.isSafeInteger(line.amountMinor) && line.amountMinor > 0,
    ) &&
    lines.reduce((total, line) => total + line.amountMinor, 0) === input.amountMinor;
  const source = itemized
    ? lines
    : [{ name: input.description, amountMinor: input.amountMinor }];
  return source.map((line) => ({
    quantity: 1,
    price_data: {
      currency,
      unit_amount: line.amountMinor,
      product_data: { name: line.name.slice(0, 250) },
    },
  }));
}

export interface SavedCard {
  paymentMethodId: string;
  brand: string | null;
  last4: string | null;
  expMonth: number | null;
  expYear: number | null;
}

/** A refund's state as Stripe reports it, mapped to what billing tracks. */
export type ProviderRefundStatus = 'pending' | 'succeeded' | 'failed';

export interface ProviderRefundUpdate {
  refundId: string;
  status: ProviderRefundStatus;
  failureReason: string | null;
}

const REFUND_EVENTS = new Set([
  'refund.created',
  'refund.updated',
  'refund.failed',
  'charge.refund.updated',
]);

/** Stripe refund statuses: canceled and failed both mean the money did not go back. */
export function providerRefundStatus(
  status: string | null | undefined,
): ProviderRefundStatus {
  if (status === 'succeeded') return 'succeeded';
  if (status === 'failed' || status === 'canceled') return 'failed';
  return 'pending';
}

export function refundUpdate(event: Stripe.Event): ProviderRefundUpdate | undefined {
  if (!event.account || !REFUND_EVENTS.has(event.type)) return;
  const refund = event.data.object as Partial<Stripe.Refund>;
  if (refund.object !== 'refund' || typeof refund.id !== 'string') return;
  return {
    refundId: refund.id,
    status: providerRefundStatus(refund.status),
    failureReason: refund.failure_reason ?? null,
  };
}

/** A succeeded payment or refund on a connected account (TASK-028). */
export interface ProviderActivity {
  objectKind: 'payment' | 'refund';
  id: string;
  amountMinor: number;
  currency: string;
  occurredAt: Date;
}

/** One balance transaction inside a payout, reduced to what staff reconcile. */
export interface ProviderPayoutTransaction {
  id: string;
  type: 'payment' | 'refund' | 'fee' | 'other';
  grossMinor: number;
  feeMinor: number;
  netMinor: number;
  /** The payment intent (payments) or refund id (refunds) billing records. */
  sourceId: string | null;
}

/** A payout from the connected account to the academy's bank (TASK-035). */
export interface ProviderPayout {
  id: string;
  status: string;
  /** YYYY-MM-DD (UTC) */
  arrivalDate: string;
  currency: string;
  amountMinor: number;
  transactions: ProviderPayoutTransaction[];
}

const PAYMENT_TRANSACTION_TYPES = new Set(['charge', 'payment']);
const REFUND_TRANSACTION_TYPES = new Set(['refund', 'payment_refund']);
const FEE_TRANSACTION_TYPES = new Set(['stripe_fee', 'application_fee', 'tax_fee']);

function sourceObjectId(source: Stripe.BalanceTransaction['source']) {
  if (!source) return null;
  return typeof source === 'string' ? source : source.id;
}

/** Reads a balance transaction; the payout's own transaction is left out. */
export function toProviderPayoutTransaction(
  transaction: Stripe.BalanceTransaction,
): ProviderPayoutTransaction | null {
  if (transaction.type === 'payout') return null;
  let type: ProviderPayoutTransaction['type'] = 'other';
  let sourceId = sourceObjectId(transaction.source);
  if (PAYMENT_TRANSACTION_TYPES.has(transaction.type)) {
    type = 'payment';
    // Billing records the payment intent; an expanded charge carries it.
    const source = transaction.source;
    if (source && typeof source !== 'string' && 'payment_intent' in source) {
      const intent = (source as Stripe.Charge).payment_intent;
      sourceId = intent ? (typeof intent === 'string' ? intent : intent.id) : sourceId;
    }
  } else if (REFUND_TRANSACTION_TYPES.has(transaction.type)) {
    type = 'refund';
  } else if (FEE_TRANSACTION_TYPES.has(transaction.type)) {
    type = 'fee';
  }
  return {
    id: transaction.id,
    type,
    grossMinor: transaction.amount,
    feeMinor: transaction.fee,
    netMinor: transaction.net,
    sourceId,
  };
}

export interface PaidBookingCheckout {
  attemptId: string;
  sessionId: string;
  paymentIntentId: string;
  amountMinor: number;
  currency: string;
}

export function paidBookingCheckout(
  event: Stripe.Event,
): PaidBookingCheckout | undefined {
  if (
    !event.account ||
    (event.type !== 'checkout.session.completed' &&
      event.type !== 'checkout.session.async_payment_succeeded')
  )
    return;
  const session = event.data.object;
  const attemptId = session.metadata?.booking_checkout_attempt_id;
  if (
    session.mode !== 'payment' ||
    session.payment_status !== 'paid' ||
    !attemptId ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(attemptId) ||
    session.client_reference_id !== attemptId ||
    typeof session.payment_intent !== 'string' ||
    typeof session.amount_total !== 'number' ||
    !Number.isSafeInteger(session.amount_total) ||
    session.amount_total <= 0 ||
    !session.currency
  )
    return;
  return {
    attemptId,
    sessionId: session.id,
    paymentIntentId: session.payment_intent,
    amountMinor: session.amount_total,
    currency: session.currency.toUpperCase(),
  };
}

/**
 * The Stripe calls Connect setup makes, behind one seam so the service can be
 * tested without the network (and so a future API change lands in one file).
 */
export interface StripeConnectGateway {
  /** Whether OAuth linking of an existing Stripe account is configured. */
  readonly oauthAvailable: boolean;
  createAccount(
    input: { orgId: string; country?: string },
    idempotencyKey: string,
  ): Promise<{ id: string }>;
  createOnboardingLink(input: {
    accountId: string;
    returnUrl: string;
    refreshUrl: string;
  }): Promise<string>;
  oauthAuthorizeUrl(input: { state: string; redirectUri: string }): string;
  exchangeOAuthCode(code: string): Promise<{ accountId: string }>;
  retrieveAccount(accountId: string): Promise<StripeConnectAccount>;
  /** The organization's Stripe Tax status and head office (ADR-009). */
  readTaxSettings?(accountId: string): Promise<StripeTaxSettings>;
  /**
   * One Stripe Tax calculation of a reference amount sold at the head office,
   * on the organization's account, so its registrations and default tax code
   * apply (ADR-009).
   */
  calculateReferenceTax?(input: {
    accountId: string;
    currency: string;
    inclusive: boolean;
    address: NonNullable<StripeTaxSettings['headOffice']>;
  }): Promise<StripeTaxCalculationResult>;
  createBookingCheckoutSession(
    input: BookingCheckoutSessionInput,
  ): Promise<CheckoutSessionHandle>;
  /**
   * An existing session while it can still be paid: its hosted link or its
   * form's secret, whichever it was made for. Null once complete or expired.
   */
  openCheckoutSession(input: {
    accountId: string;
    sessionId: string;
  }): Promise<CheckoutSessionHandle | null>;
  /**
   * Closes a payment page so a different one can replace it. False when it was
   * already paid, so the caller must not open another.
   */
  expireCheckoutSession(input: {
    accountId: string;
    sessionId: string;
  }): Promise<boolean>;
  /**
   * Refunds part or all of a payment on the organization's account. The
   * idempotency key makes a retried call return the same refund.
   */
  createRefund(input: {
    accountId: string;
    paymentIntentId: string;
    amountMinor: number;
    idempotencyKey: string;
    metadata: Record<string, string>;
  }): Promise<{ id: string; status: ProviderRefundStatus; failureReason: string | null }>;
  retrieveRefund(input: {
    accountId: string;
    refundId: string;
  }): Promise<{ id: string; status: ProviderRefundStatus; failureReason: string | null }>;
  /** Checkout for a family payment of open items (TASK-011). */
  createFamilyCheckoutSession(input: FamilyCheckoutInput): Promise<CheckoutSessionHandle>;
  /** The family's Stripe customer on the organization's account (CON-002), created once. */
  ensureCustomer(input: {
    accountId: string;
    billingAccountId: string;
    name?: string;
    email?: string;
  }): Promise<string>;
  /** Checkout in setup mode: saves a card for autopay without charging it (TASK-007, TASK-013). */
  createSetupSession(input: {
    methodId: string;
    accountId: string;
    customerId: string;
    currency: string;
    successUrl: string;
    cancelUrl: string;
    ui?: CheckoutUi;
  }): Promise<CheckoutSessionHandle>;
  readSetupResult(input: {
    accountId: string;
    setupIntentId: string;
  }): Promise<SavedCard>;
  /** The card a booking payment used, when the family agreed to save it. */
  readPaymentCard(input: {
    accountId: string;
    paymentIntentId: string;
  }): Promise<SavedCard>;
  /** An automatic charge of a saved card, off session (TASK-013). */
  chargeSavedMethod(input: {
    paymentId: string;
    accountId: string;
    customerId: string;
    paymentMethodId: string;
    amountMinor: number;
    currency: string;
  }): Promise<{
    id: string;
    status: 'succeeded' | 'processing' | 'failed';
    reason: string | null;
  }>;
  detachPaymentMethod(input: {
    accountId: string;
    paymentMethodId: string;
  }): Promise<void>;
  /**
   * Succeeded payment intents and refunds created in [from, to) on the
   * organization's account, for the daily reconciliation (TASK-028).
   */
  listSucceededActivity(input: {
    accountId: string;
    from: Date;
    to: Date;
  }): Promise<ProviderActivity[]>;
  /**
   * A past payment on the organization's account by payment intent, charge or
   * checkout session id, for recording legacy Payment Link payments (TASK-042).
   * Null when Stripe has no such payment.
   */
  retrieveLegacyPayment?(input: {
    accountId: string;
    transactionId: string;
  }): Promise<LegacyStripePayment | null>;
  /**
   * Payouts to the organization's bank that arrive in [from, to), each with the
   * balance transactions it paid out, for the staff Payouts page (TASK-035).
   */
  listPayouts?(input: {
    accountId: string;
    from: Date;
    to: Date;
  }): Promise<ProviderPayout[]>;
  verifyEvent(rawBody: Buffer, signature: string): StripeConnectEvent;
  /** Whether the platform's own Stripe key is set, so Connect onboarding and OAuth work. */
  readonly platformAvailable: boolean;
  /**
   * Checks an organization's own key (ADR-011): the account it belongs to, and
   * whether it is a live key. Throws when Stripe refuses the key.
   */
  inspectApiKey(
    apiKey: string,
  ): Promise<{ account: StripeConnectAccount; livemode: boolean }>;
  /** Registers the webhook on the organization's own account; returns its id and signing secret. */
  createAccountWebhook(input: {
    apiKey: string;
    url: string;
    events: readonly string[];
  }): Promise<{ id: string; secret: string }>;
  /** Removes a webhook the API registered on an organization's own account. */
  deleteAccountWebhook(input: { apiKey: string; endpointId: string }): Promise<void>;
  /** Verifies a webhook from an organization's own account and attributes it to that account. */
  verifyAccountEvent(
    rawBody: Buffer,
    signature: string,
    input: { webhookSecret: string; accountId: string },
  ): StripeConnectEvent;
  /** Forgets cached own-key clients, after a key is connected, replaced or removed. */
  forgetApiKeys(): void;
  /** The platform's publishable key, for the payment form on Connect accounts (ADR-030). */
  readonly platformPublishableKey?: string | null;
  /**
   * Registers a web host on the account, so Apple Pay and other wallets show
   * in the form on our own page (ADR-030). Safe to repeat.
   */
  registerPaymentMethodDomain?(input: {
    accountId: string;
    domain: string;
  }): Promise<void>;
  /**
   * A card setup session staff mount to check the form loads with the
   * account's publishable key (ADR-030 TASK-020). It belongs to no family, so
   * a card saved through it is never stored, and it closes after 30 minutes.
   */
  createFormTestSession?(input: { accountId: string }): Promise<CheckoutSessionHandle>;
}

/**
 * Where the gateway finds an organization's own Stripe key for an account id
 * (ADR-011). Null for Connect accounts, which use the platform key.
 */
export interface StripeApiKeySource {
  apiKeyForAccount(accountId: string): Promise<string | null>;
}

export interface LegacyStripePayment {
  paymentIntentId: string | null;
  status: string;
  amountMinor: number;
  refundedMinor: number;
  currency: string;
  paidAt: Date;
  paymentLinkId: string | null;
}

export const STRIPE_CONNECT_GATEWAY = Symbol('STRIPE_CONNECT_GATEWAY');

/** A day of one organization's Stripe activity well past any tutoring business's volume. */
const RECONCILIATION_PAGE_LIMIT = 10_000;
/** A month of payouts; Stripe pays out at most daily. */
const PAYOUT_PAGE_LIMIT = 100;

export interface StripeConnectConfig {
  secretKey: string;
  webhookSecret: string | null;
  clientId: string | null;
  /** The platform's publishable key: the payment form loads with it on Connect accounts. */
  publishableKey?: string | null;
}

const PUBLISHABLE_KEY = /^pk_(live|test)_[A-Za-z0-9]{16,247}$/;

export function stripeConnectConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): StripeConnectConfig | null {
  const secretKey = env.STRIPE_SECRET_KEY?.trim();
  if (!secretKey) return null;
  return {
    secretKey,
    webhookSecret: env.STRIPE_CONNECT_WEBHOOK_SECRET?.trim() || null,
    clientId: env.STRIPE_CONNECT_CLIENT_ID?.trim() || null,
    publishableKey: (() => {
      const key = env.STRIPE_PUBLISHABLE_KEY?.trim();
      // A key from the other mode loads a form that can never pay.
      return key &&
        PUBLISHABLE_KEY.test(key) &&
        key.includes('_test_') === secretKey.includes('_test_')
        ? key
        : null;
    })(),
  };
}

export function toStripeConnectAccount(account: Stripe.Account): StripeConnectAccount {
  const requirements = account.requirements;
  return {
    id: account.id,
    chargesEnabled: account.charges_enabled ?? false,
    payoutsEnabled: account.payouts_enabled ?? false,
    detailsSubmitted: account.details_submitted ?? false,
    requirementsDue: [
      ...new Set([
        ...(requirements?.past_due ?? []),
        ...(requirements?.currently_due ?? []),
      ]),
    ].sort(),
    disabledReason: requirements?.disabled_reason ?? null,
  };
}

function productData(name: string, description: string | null) {
  return description ? { name, description } : { name };
}

/** Events whose `data.object` is the connected account itself. */
const ACCOUNT_EVENTS = new Set(['account.updated']);

const API_KEY_CACHE_MS = 60_000;

function newStripeClient(secretKey: string) {
  return new Stripe(secretKey, {
    appInfo: { name: 'iconicedu-api' },
    maxNetworkRetries: 2,
  });
}

/**
 * Stripe SDK implementation. An organization is either a Standard connected
 * account reached with the platform key and the `Stripe-Account` header
 * (ADR-008), or its own account reached with its own key (ADR-011). Every
 * account-scoped call resolves which by account id, so billing and booking
 * never need to know.
 */
export class StripeSdkConnectGateway implements StripeConnectGateway {
  private readonly stripe: Stripe | null;
  private readonly apiKeyCache = new Map<
    string,
    { key: string | null; expiresAt: number }
  >();
  private readonly apiKeyClients = new Map<string, Stripe>();

  constructor(
    private readonly config: StripeConnectConfig | null,
    private readonly apiKeys?: StripeApiKeySource,
  ) {
    this.stripe = config ? newStripeClient(config.secretKey) : null;
  }

  get oauthAvailable() {
    return Boolean(this.config?.clientId);
  }

  get platformAvailable() {
    return Boolean(this.stripe);
  }

  get platformPublishableKey() {
    return this.config?.publishableKey ?? null;
  }

  async registerPaymentMethodDomain(input: { accountId: string; domain: string }) {
    const { stripe, account } = await this.on(input.accountId);
    const existing = await stripe.paymentMethodDomains.list(
      { domain_name: input.domain, limit: 1 },
      { ...account },
    );
    const found = existing.data[0];
    if (found) {
      if (!found.enabled)
        await stripe.paymentMethodDomains.update(
          found.id,
          { enabled: true },
          { ...account },
        );
      return;
    }
    await stripe.paymentMethodDomains.create(
      { domain_name: input.domain, enabled: true },
      { ...account, idempotencyKey: `payment-domain:${input.accountId}:${input.domain}` },
    );
  }

  forgetApiKeys() {
    this.apiKeyCache.clear();
    this.apiKeyClients.clear();
  }

  private platform(): Stripe {
    if (!this.stripe)
      throw new Error('Stripe Connect is not configured on this platform');
    return this.stripe;
  }

  private clientForKey(key: string) {
    let client = this.apiKeyClients.get(key);
    if (!client) {
      client = newStripeClient(key);
      this.apiKeyClients.set(key, client);
    }
    return client;
  }

  /** The client and request options for one account: its own key, or the platform plus header. */
  private async on(accountId: string): Promise<{
    stripe: Stripe;
    account: { stripeAccount?: string };
    direct: boolean;
  }> {
    const cached = this.apiKeyCache.get(accountId);
    let key = cached && cached.expiresAt > Date.now() ? cached.key : undefined;
    if (key === undefined) {
      key = (await this.apiKeys?.apiKeyForAccount(accountId)) ?? null;
      this.apiKeyCache.set(accountId, { key, expiresAt: Date.now() + API_KEY_CACHE_MS });
    }
    if (key) return { stripe: this.clientForKey(key), account: {}, direct: true };
    return {
      stripe: this.platform(),
      account: { stripeAccount: accountId },
      direct: false,
    };
  }

  async inspectApiKey(apiKey: string) {
    const client = newStripeClient(apiKey);
    // Without an id, this is the account the key belongs to.
    const account = await client.accounts.retrieveCurrent();
    return {
      account: { ...toStripeConnectAccount(account), id: account.id },
      livemode: !apiKey.includes('_test_'),
    };
  }

  async createAccountWebhook(input: {
    apiKey: string;
    url: string;
    events: readonly string[];
  }) {
    const endpoint = await newStripeClient(input.apiKey).webhookEndpoints.create({
      url: input.url,
      enabled_events: [
        ...input.events,
      ] as Stripe.WebhookEndpointCreateParams.EnabledEvent[],
      description: 'IconicEdu billing',
    });
    if (!endpoint.secret) throw new Error('Stripe returned no webhook signing secret');
    return { id: endpoint.id, secret: endpoint.secret };
  }

  async deleteAccountWebhook(input: { apiKey: string; endpointId: string }) {
    await newStripeClient(input.apiKey).webhookEndpoints.del(input.endpointId);
  }

  verifyAccountEvent(
    rawBody: Buffer,
    signature: string,
    input: { webhookSecret: string; accountId: string },
  ): StripeConnectEvent {
    const event = Stripe.webhooks.constructEvent(rawBody, signature, input.webhookSecret);
    // Events from an account's own endpoint carry no `account`; it is the org's account.
    return toConnectEvent({ ...event, account: input.accountId } as Stripe.Event);
  }

  async createAccount(
    input: { orgId: string; country?: string },
    idempotencyKey: string,
  ) {
    const account = await this.platform().accounts.create(
      {
        type: 'standard',
        ...(input.country ? { country: input.country } : {}),
        metadata: { org_id: input.orgId },
      },
      { idempotencyKey },
    );
    return { id: account.id };
  }

  async createOnboardingLink(input: {
    accountId: string;
    returnUrl: string;
    refreshUrl: string;
  }) {
    const link = await this.platform().accountLinks.create({
      account: input.accountId,
      type: 'account_onboarding',
      return_url: input.returnUrl,
      refresh_url: input.refreshUrl,
    });
    return link.url;
  }

  oauthAuthorizeUrl(input: { state: string; redirectUri: string }) {
    const clientId = this.config?.clientId;
    if (!clientId) throw new Error('Stripe OAuth is not configured');
    return this.platform().oauth.authorizeUrl({
      response_type: 'code',
      client_id: clientId,
      scope: 'read_write',
      redirect_uri: input.redirectUri,
      state: input.state,
    });
  }

  async exchangeOAuthCode(code: string) {
    const token = await this.platform().oauth.token({
      grant_type: 'authorization_code',
      code,
    });
    if (!token.stripe_user_id) throw new Error('Stripe OAuth returned no account');
    return { accountId: token.stripe_user_id };
  }

  async retrieveAccount(accountId: string) {
    const { stripe, direct } = await this.on(accountId);
    const account = direct
      ? await stripe.accounts.retrieveCurrent()
      : await stripe.accounts.retrieve(accountId);
    return toStripeConnectAccount(account);
  }

  async readTaxSettings(accountId: string): Promise<StripeTaxSettings> {
    const { stripe, account } = await this.on(accountId);
    const settings = await stripe.tax.settings.retrieve({}, { ...account });
    const address = settings.head_office?.address;
    return {
      status: settings.status,
      headOffice: address?.country
        ? {
            country: address.country,
            line1: address.line1 ?? null,
            line2: address.line2 ?? null,
            city: address.city ?? null,
            state: address.state ?? null,
            postalCode: address.postal_code ?? null,
          }
        : null,
    };
  }

  async calculateReferenceTax(input: {
    accountId: string;
    currency: string;
    inclusive: boolean;
    address: NonNullable<StripeTaxSettings['headOffice']>;
  }): Promise<StripeTaxCalculationResult> {
    const { stripe, account } = await this.on(input.accountId);
    const calculation = await stripe.tax.calculations.create(
      {
        currency: input.currency.toLowerCase(),
        line_items: [
          {
            amount: STRIPE_TAX_REFERENCE_MINOR,
            reference: 'tutoring-lesson-rate',
            tax_behavior: input.inclusive ? 'inclusive' : 'exclusive',
          },
        ],
        // Tutoring is sold from the academy, so the rate is read at its head
        // office. Families elsewhere are a known gap (ADR-009).
        customer_details: {
          address: {
            country: input.address.country,
            line1: input.address.line1,
            line2: input.address.line2,
            city: input.address.city,
            state: input.address.state,
            postal_code: input.address.postalCode,
          },
          address_source: 'billing',
        },
        expand: ['line_items.data.tax_breakdown'],
      },
      { ...account },
    );
    if (!calculation.id) throw new Error('Stripe returned no tax calculation');
    const taxNames = (calculation.line_items?.data ?? []).flatMap((line) =>
      (line.tax_breakdown ?? [])
        .filter((part) => part.amount > 0)
        .map((part) => part.tax_rate_details?.display_name ?? ''),
    );
    return {
      calculationId: calculation.id,
      amountMinor: STRIPE_TAX_REFERENCE_MINOR,
      inclusive: input.inclusive,
      taxMinor: input.inclusive
        ? calculation.tax_amount_inclusive
        : calculation.tax_amount_exclusive,
      taxNames,
    };
  }

  async createBookingCheckoutSession(input: BookingCheckoutSessionInput) {
    const { stripe, account } = await this.on(input.accountId);
    const expiresAt = Math.floor(input.expiresAt.getTime() / 1000);
    const now = Math.floor(Date.now() / 1000);
    if (expiresAt - now < 30 * 60 || expiresAt - now > 24 * 60 * 60) {
      throw new RangeError(
        'Booking expiry is outside the Stripe Checkout session window',
      );
    }
    // No platform fee: the academy keeps the whole payment (ADR-030).
    const paymentIntentData = input.saveCardMethodId
      ? { setup_future_usage: 'off_session' as const }
      : {};
    const session = await stripe.checkout.sessions.create(
      {
        mode: 'payment',
        // Cards (with Apple Pay and Google Pay) and Link (ADR-008). Bank debits
        // settle days later and stay off until DEP-011 sets their risk limits.
        // A payment that saves the card takes cards only, like card setup.
        allowed_payment_method_types: input.saveCardMethodId
          ? ['card']
          : ['card', 'link'],
        ...(input.customerId
          ? {
              customer: input.customerId,
              // The card the guardian saved for autopay was stored with
              // limited redisplay; offer it again to the same family here.
              saved_payment_method_options: {
                allow_redisplay_filters: ['always' as const, 'limited' as const],
              },
            }
          : {
              customer_creation: 'always' as const,
              ...(input.customerEmail ? { customer_email: input.customerEmail } : {}),
            }),
        ...(Object.keys(paymentIntentData).length
          ? { payment_intent_data: paymentIntentData }
          : {}),
        // Autopay charges the billing currency, so the saved card is set up in it.
        ...(input.saveCardMethodId
          ? { adaptive_pricing: { enabled: false } }
          : input.adaptivePricing
            ? { adaptive_pricing: { enabled: true } }
            : {}),
        expires_at: expiresAt,
        ...checkoutUiParams(input.ui, input),
        client_reference_id: input.attemptId,
        metadata: {
          booking_checkout_attempt_id: input.attemptId,
          ...(input.saveCardMethodId
            ? { family_payment_method_id: input.saveCardMethodId }
            : {}),
          ...priceBreakdownMetadata(input.breakdown),
        },
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: input.currency.toLowerCase(),
              unit_amount: input.amountMinor,
              product_data: productData(
                'Tutoring lesson credit',
                describePriceBreakdown(input.currency, input.breakdown),
              ),
            },
          },
        ],
      },
      {
        ...account,
        idempotencyKey: uiKey(
          [
            'booking-checkout',
            input.attemptId,
            input.saveCardMethodId,
            input.replacesSessionId,
          ]
            .filter(Boolean)
            .join(':'),
          input.ui,
        ),
      },
    );
    return checkoutSessionHandle(session, input.ui);
  }

  async openCheckoutSession(input: { accountId: string; sessionId: string }) {
    const { stripe, account } = await this.on(input.accountId);
    const session = await stripe.checkout.sessions.retrieve(input.sessionId, undefined, {
      ...account,
    });
    if (session.status !== 'open') return null;
    return {
      id: session.id,
      url: session.url ?? null,
      clientSecret: session.url ? null : (session.client_secret ?? null),
    };
  }

  async expireCheckoutSession(input: { accountId: string; sessionId: string }) {
    const { stripe, account } = await this.on(input.accountId);
    const read = async () =>
      (
        await stripe.checkout.sessions.retrieve(input.sessionId, undefined, {
          ...account,
        })
      ).status;
    const status = await read();
    if (status !== 'open') return status === 'expired';
    try {
      await stripe.checkout.sessions.expire(input.sessionId, undefined, { ...account });
      return true;
    } catch (error) {
      // It was paid or lapsed between the read and the request.
      const latest = await read();
      if (latest === 'open') throw error;
      return latest === 'expired';
    }
  }

  async createRefund(input: {
    accountId: string;
    paymentIntentId: string;
    amountMinor: number;
    idempotencyKey: string;
    metadata: Record<string, string>;
  }) {
    const { stripe, account, direct } = await this.on(input.accountId);
    const refund = await stripe.refunds.create(
      {
        payment_intent: input.paymentIntentId,
        amount: input.amountMinor,
        reason: 'requested_by_customer',
        // Payments from before ADR-030 may carry a platform fee: return it in
        // proportion, so the platform keeps no fee on money given back.
        ...(direct ? {} : { refund_application_fee: true }),
        metadata: input.metadata,
      },
      { ...account, idempotencyKey: input.idempotencyKey },
    );
    return {
      id: refund.id,
      status: providerRefundStatus(refund.status),
      failureReason: refund.failure_reason ?? null,
    };
  }

  async retrieveRefund(input: { accountId: string; refundId: string }) {
    const { stripe, account } = await this.on(input.accountId);
    const refund = await stripe.refunds.retrieve(input.refundId, undefined, {
      ...account,
    });
    return {
      id: refund.id,
      status: providerRefundStatus(refund.status),
      failureReason: refund.failure_reason ?? null,
    };
  }

  async retrieveLegacyPayment(input: {
    accountId: string;
    transactionId: string;
  }): Promise<LegacyStripePayment | null> {
    const { stripe, account } = await this.on(input.accountId);
    const options = { ...account };
    const id = input.transactionId.trim();
    try {
      let intentId: string | null = null;
      let paymentLinkId: string | null = null;
      if (id.startsWith('cs_')) {
        const session = await stripe.checkout.sessions.retrieve(id, {}, options);
        intentId =
          typeof session.payment_intent === 'string'
            ? session.payment_intent
            : (session.payment_intent?.id ?? null);
        paymentLinkId =
          typeof session.payment_link === 'string'
            ? session.payment_link
            : (session.payment_link?.id ?? null);
      } else if (id.startsWith('ch_') || id.startsWith('py_')) {
        const charge = await stripe.charges.retrieve(id, {}, options);
        intentId =
          typeof charge.payment_intent === 'string'
            ? charge.payment_intent
            : (charge.payment_intent?.id ?? null);
        if (!intentId)
          return {
            paymentIntentId: null,
            status: charge.status,
            amountMinor: charge.amount_captured,
            refundedMinor: charge.amount_refunded,
            currency: charge.currency.toUpperCase(),
            paidAt: new Date(charge.created * 1000),
            paymentLinkId: null,
          };
      } else {
        intentId = id;
      }
      if (!intentId) return null;
      const intent = await stripe.paymentIntents.retrieve(
        intentId,
        { expand: ['latest_charge'] },
        options,
      );
      const charge =
        intent.latest_charge && typeof intent.latest_charge !== 'string'
          ? intent.latest_charge
          : null;
      return {
        paymentIntentId: intent.id,
        status: intent.status,
        amountMinor: intent.amount_received,
        refundedMinor: charge?.amount_refunded ?? 0,
        currency: intent.currency.toUpperCase(),
        paidAt: new Date(intent.created * 1000),
        paymentLinkId,
      };
    } catch (error) {
      if ((error as { code?: string }).code === 'resource_missing') return null;
      throw error;
    }
  }

  async listSucceededActivity(input: { accountId: string; from: Date; to: Date }) {
    const { stripe, account } = await this.on(input.accountId);
    const created = {
      gte: Math.floor(input.from.getTime() / 1000),
      lt: Math.floor(input.to.getTime() / 1000),
    };
    const options = { ...account };
    const [intents, refunds] = await Promise.all([
      stripe.paymentIntents
        .list({ created, limit: 100 }, options)
        .autoPagingToArray({ limit: RECONCILIATION_PAGE_LIMIT }),
      stripe.refunds
        .list({ created, limit: 100 }, options)
        .autoPagingToArray({ limit: RECONCILIATION_PAGE_LIMIT }),
    ]);
    const activity: ProviderActivity[] = [];
    for (const intent of intents) {
      if (intent.status !== 'succeeded') continue;
      activity.push({
        objectKind: 'payment',
        id: intent.id,
        amountMinor: intent.amount_received,
        currency: intent.currency.toUpperCase(),
        occurredAt: new Date(intent.created * 1000),
      });
    }
    for (const refund of refunds) {
      if (refund.status !== 'succeeded') continue;
      activity.push({
        objectKind: 'refund',
        id: refund.id,
        amountMinor: refund.amount,
        currency: refund.currency.toUpperCase(),
        occurredAt: new Date(refund.created * 1000),
      });
    }
    return activity;
  }

  async listPayouts(input: { accountId: string; from: Date; to: Date }) {
    const { stripe, account } = await this.on(input.accountId);
    const options = { ...account };
    const payouts = await stripe.payouts
      .list(
        {
          arrival_date: {
            gte: Math.floor(input.from.getTime() / 1000),
            lt: Math.floor(input.to.getTime() / 1000),
          },
          limit: 100,
        },
        options,
      )
      .autoPagingToArray({ limit: PAYOUT_PAGE_LIMIT });
    const result: ProviderPayout[] = [];
    for (const payout of payouts) {
      const transactions = await stripe.balanceTransactions
        .list({ payout: payout.id, limit: 100, expand: ['data.source'] }, options)
        .autoPagingToArray({ limit: RECONCILIATION_PAGE_LIMIT });
      result.push({
        id: payout.id,
        status: payout.status,
        arrivalDate: new Date(payout.arrival_date * 1000).toISOString().slice(0, 10),
        currency: payout.currency.toUpperCase(),
        amountMinor: payout.amount,
        transactions: transactions.flatMap(
          (row) => toProviderPayoutTransaction(row) ?? [],
        ),
      });
    }
    return result;
  }

  async createFamilyCheckoutSession(input: FamilyCheckoutInput) {
    const { stripe, account } = await this.on(input.accountId);
    const session = await stripe.checkout.sessions.create(
      {
        mode: 'payment',
        allowed_payment_method_types: ['card', 'link'],
        ...(input.customerId
          ? { customer: input.customerId }
          : { customer_creation: 'always' as const }),
        payment_intent_data: {
          metadata: { family_payment_id: input.paymentId, origin: 'checkout' },
        },
        ...checkoutUiParams(input.ui, input),
        client_reference_id: input.paymentId,
        metadata: { family_payment_id: input.paymentId },
        line_items: familyCheckoutLines(input),
        ...(input.adaptivePricing ? { adaptive_pricing: { enabled: true } } : {}),
      },
      {
        ...account,
        idempotencyKey: uiKey(`family-payment:${input.paymentId}`, input.ui),
      },
    );
    return checkoutSessionHandle(session, input.ui);
  }

  async ensureCustomer(input: {
    accountId: string;
    billingAccountId: string;
    name?: string;
    email?: string;
  }) {
    const { stripe, account } = await this.on(input.accountId);
    const customer = await stripe.customers.create(
      {
        ...(input.name ? { name: input.name } : {}),
        ...(input.email ? { email: input.email } : {}),
        metadata: { billing_account_id: input.billingAccountId },
      },
      {
        ...account,
        // Stripe refuses a key reused with other details, so it varies by email;
        // hashed, because keys should not hold personal data.
        idempotencyKey: [
          'family-customer',
          input.accountId,
          input.billingAccountId,
          input.email
            ? createHash('sha256').update(input.email).digest('hex').slice(0, 16)
            : undefined,
        ]
          .filter(Boolean)
          .join(':'),
      },
    );
    return customer.id;
  }

  async createFormTestSession(input: { accountId: string }) {
    const { stripe, account } = await this.on(input.accountId);
    const session = await stripe.checkout.sessions.create(
      {
        mode: 'setup',
        ui_mode: 'elements',
        // Card only, so the session never leaves for a bank and needs no return address.
        allowed_payment_method_types: ['card'],
        // Stripe's shortest lifetime.
        expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
        metadata: { iconicedu_purpose: 'payment_form_test' },
      },
      account,
    );
    return checkoutSessionHandle(session, 'in_page');
  }

  async createSetupSession(input: {
    methodId: string;
    accountId: string;
    customerId: string;
    currency: string;
    successUrl: string;
    cancelUrl: string;
    ui?: CheckoutUi;
  }) {
    const { stripe, account } = await this.on(input.accountId);
    const session = await stripe.checkout.sessions.create(
      {
        mode: 'setup',
        currency: input.currency.toLowerCase(),
        allowed_payment_method_types: ['card'],
        customer: input.customerId,
        ...checkoutUiParams(input.ui, input),
        client_reference_id: input.methodId,
        metadata: { family_payment_method_id: input.methodId },
        setup_intent_data: { metadata: { family_payment_method_id: input.methodId } },
        // Our own form says this itself; the text is for Stripe's hosted page.
        ...(input.ui === 'in_page'
          ? {}
          : {
              custom_text: {
                submit: {
                  message: "You won't be charged today. This only saves your card.",
                },
              },
            }),
      },
      {
        ...account,
        idempotencyKey: uiKey(`family-payment-method:${input.methodId}`, input.ui),
      },
    );
    return checkoutSessionHandle(session, input.ui);
  }

  async readSetupResult(input: { accountId: string; setupIntentId: string }) {
    const { stripe, account } = await this.on(input.accountId);
    const intent = await stripe.setupIntents.retrieve(
      input.setupIntentId,
      { expand: ['payment_method'] },
      { ...account },
    );
    return savedCardOf(intent);
  }

  async readPaymentCard(input: { accountId: string; paymentIntentId: string }) {
    const { stripe, account } = await this.on(input.accountId);
    const intent = await stripe.paymentIntents.retrieve(
      input.paymentIntentId,
      { expand: ['payment_method'] },
      { ...account },
    );
    return savedCardOf(intent);
  }

  async chargeSavedMethod(input: {
    paymentId: string;
    accountId: string;
    customerId: string;
    paymentMethodId: string;
    amountMinor: number;
    currency: string;
  }) {
    const { stripe, account } = await this.on(input.accountId);
    try {
      const intent = await stripe.paymentIntents.create(
        {
          amount: input.amountMinor,
          currency: input.currency.toLowerCase(),
          customer: input.customerId,
          payment_method: input.paymentMethodId,
          off_session: true,
          confirm: true,
          metadata: { family_payment_id: input.paymentId, origin: 'autopay' },
        },
        {
          ...account,
          idempotencyKey: `family-payment:${input.paymentId}`,
        },
      );
      return {
        id: intent.id,
        status:
          intent.status === 'succeeded'
            ? ('succeeded' as const)
            : intent.status === 'processing'
              ? ('processing' as const)
              : ('failed' as const),
        reason:
          intent.status === 'succeeded' || intent.status === 'processing'
            ? null
            : 'The card needs the family to confirm the payment',
      };
    } catch (error) {
      // A declined or authentication-required card: the family pays manually instead.
      const stripeError = error as {
        type?: string;
        message?: string;
        raw?: { payment_intent?: { id?: string } };
      };
      if (stripeError.type === 'StripeCardError')
        return {
          id: stripeError.raw?.payment_intent?.id ?? '',
          status: 'failed' as const,
          reason: stripeError.message ?? 'The card was declined',
        };
      throw error;
    }
  }

  async detachPaymentMethod(input: { accountId: string; paymentMethodId: string }) {
    const { stripe, account } = await this.on(input.accountId);
    await stripe.paymentMethods.detach(input.paymentMethodId, undefined, {
      ...account,
    });
  }

  verifyEvent(rawBody: Buffer, signature: string): StripeConnectEvent {
    if (!this.config?.webhookSecret)
      throw new Error('Stripe webhook secret is not configured');
    return toConnectEvent(
      this.platform().webhooks.constructEvent(
        rawBody,
        signature,
        this.config.webhookSecret,
      ),
    );
  }
}

function savedCardOf(intent: {
  status: string;
  payment_method: string | Stripe.PaymentMethod | null;
}): SavedCard {
  const method = intent.payment_method;
  if (intent.status !== 'succeeded' || !method || typeof method === 'string')
    throw new Error('The payment method was not saved');
  return {
    paymentMethodId: method.id,
    brand: method.card?.brand ?? null,
    last4: method.card?.last4 ?? null,
    expMonth: method.card?.exp_month ?? null,
    expYear: method.card?.exp_year ?? null,
  };
}

/** A verified Stripe event reduced to what the platform acts on. */
function toConnectEvent(event: Stripe.Event): StripeConnectEvent {
  const object = event.data.object as { id?: string };
  return {
    id: event.id,
    type: event.type,
    accountId:
      event.account ?? (ACCOUNT_EVENTS.has(event.type) && object.id ? object.id : null),
    paidBookingCheckout: paidBookingCheckout(event),
    refundUpdate: refundUpdate(event),
    familyPayment: familyPaymentEvent(event),
    savedPaymentMethod: savedPaymentMethodEvent(event),
  };
}
