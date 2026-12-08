import Stripe from 'stripe';

export interface BookingCheckoutSessionInput {
  attemptId: string;
  accountId: string;
  /** The family's Stripe customer on the organization's account; created by Checkout when absent. */
  customerId?: string;
  amountMinor: number;
  currency: string;
  successUrl: string;
  cancelUrl: string;
  expiresAt: Date;
  /** Platform application fee on this direct charge (CON-005); omitted or 0 for none. */
  applicationFeeMinor?: number;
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

/** A setup session finished: the family saved a payment method. */
export interface SavedPaymentMethodEvent {
  methodId: string;
  setupSessionId: string;
  setupIntentId: string;
}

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
  if (
    session.mode !== 'setup' ||
    !methodId ||
    !UUID.test(methodId) ||
    typeof session.setup_intent !== 'string'
  )
    return;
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
  applicationFeeMinor?: number;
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
  createBookingCheckoutSession(
    input: BookingCheckoutSessionInput,
  ): Promise<{ id: string; url: string }>;
  /** An existing session's link while it can still be paid; null once complete or expired. */
  openCheckoutSessionUrl(input: {
    accountId: string;
    sessionId: string;
  }): Promise<string | null>;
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
  createFamilyCheckoutSession(
    input: FamilyCheckoutInput,
  ): Promise<{ id: string; url: string }>;
  /** The family's Stripe customer on the organization's account (CON-002), created once. */
  ensureCustomer(input: {
    accountId: string;
    billingAccountId: string;
    name?: string;
  }): Promise<string>;
  /** Checkout in setup mode: saves a card for autopay without charging it (TASK-007, TASK-013). */
  createSetupSession(input: {
    methodId: string;
    accountId: string;
    customerId: string;
    currency: string;
    successUrl: string;
    cancelUrl: string;
  }): Promise<{ id: string; url: string }>;
  readSetupResult(input: {
    accountId: string;
    setupIntentId: string;
  }): Promise<SavedCard>;
  /** An automatic charge of a saved card, off session (TASK-013). */
  chargeSavedMethod(input: {
    paymentId: string;
    accountId: string;
    customerId: string;
    paymentMethodId: string;
    amountMinor: number;
    currency: string;
    applicationFeeMinor?: number;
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
}

export function stripeConnectConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): StripeConnectConfig | null {
  const secretKey = env.STRIPE_SECRET_KEY?.trim();
  if (!secretKey) return null;
  return {
    secretKey,
    webhookSecret: env.STRIPE_CONNECT_WEBHOOK_SECRET?.trim() || null,
    clientId: env.STRIPE_CONNECT_CLIENT_ID?.trim() || null,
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

/** Events whose `data.object` is the connected account itself. */
const ACCOUNT_EVENTS = new Set(['account.updated']);

/** Stripe SDK implementation. Each organization is a Standard (full-Dashboard) account. */
export class StripeSdkConnectGateway implements StripeConnectGateway {
  private readonly stripe: Stripe;

  constructor(private readonly config: StripeConnectConfig) {
    this.stripe = new Stripe(config.secretKey, {
      appInfo: { name: 'iconicedu-api' },
      maxNetworkRetries: 2,
    });
  }

  get oauthAvailable() {
    return Boolean(this.config.clientId);
  }

  async createAccount(
    input: { orgId: string; country?: string },
    idempotencyKey: string,
  ) {
    const account = await this.stripe.accounts.create(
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
    const link = await this.stripe.accountLinks.create({
      account: input.accountId,
      type: 'account_onboarding',
      return_url: input.returnUrl,
      refresh_url: input.refreshUrl,
    });
    return link.url;
  }

  oauthAuthorizeUrl(input: { state: string; redirectUri: string }) {
    if (!this.config.clientId) throw new Error('Stripe OAuth is not configured');
    return this.stripe.oauth.authorizeUrl({
      response_type: 'code',
      client_id: this.config.clientId,
      scope: 'read_write',
      redirect_uri: input.redirectUri,
      state: input.state,
    });
  }

  async exchangeOAuthCode(code: string) {
    const token = await this.stripe.oauth.token({
      grant_type: 'authorization_code',
      code,
    });
    if (!token.stripe_user_id) throw new Error('Stripe OAuth returned no account');
    return { accountId: token.stripe_user_id };
  }

  async retrieveAccount(accountId: string) {
    return toStripeConnectAccount(await this.stripe.accounts.retrieve(accountId));
  }

  async createBookingCheckoutSession(input: BookingCheckoutSessionInput) {
    const expiresAt = Math.floor(input.expiresAt.getTime() / 1000);
    const now = Math.floor(Date.now() / 1000);
    if (expiresAt - now < 30 * 60 || expiresAt - now > 24 * 60 * 60) {
      throw new RangeError(
        'Booking expiry is outside the Stripe Checkout session window',
      );
    }
    const session = await this.stripe.checkout.sessions.create(
      {
        mode: 'payment',
        // Cards (with Apple Pay and Google Pay) and Link (ADR-008). Bank debits
        // settle days later and stay off until DEP-011 sets their risk limits.
        allowed_payment_method_types: ['card', 'link'],
        ...(input.customerId
          ? {
              customer: input.customerId,
              // The card the guardian saved for autopay was stored with
              // limited redisplay; offer it again to the same family here.
              saved_payment_method_options: {
                allow_redisplay_filters: ['always' as const, 'limited' as const],
              },
            }
          : { customer_creation: 'always' as const }),
        ...(input.applicationFeeMinor
          ? { payment_intent_data: { application_fee_amount: input.applicationFeeMinor } }
          : {}),
        expires_at: expiresAt,
        success_url: input.successUrl,
        cancel_url: input.cancelUrl,
        client_reference_id: input.attemptId,
        metadata: { booking_checkout_attempt_id: input.attemptId },
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: input.currency.toLowerCase(),
              unit_amount: input.amountMinor,
              product_data: { name: 'Tutoring lesson credit' },
            },
          },
        ],
      },
      {
        stripeAccount: input.accountId,
        idempotencyKey: `booking-checkout:${input.attemptId}`,
      },
    );
    if (!session.url) throw new Error('Stripe returned no booking checkout URL');
    return { id: session.id, url: session.url };
  }

  async openCheckoutSessionUrl(input: { accountId: string; sessionId: string }) {
    const session = await this.stripe.checkout.sessions.retrieve(
      input.sessionId,
      undefined,
      {
        stripeAccount: input.accountId,
      },
    );
    return session.status === 'open' ? session.url : null;
  }

  async createRefund(input: {
    accountId: string;
    paymentIntentId: string;
    amountMinor: number;
    idempotencyKey: string;
    metadata: Record<string, string>;
  }) {
    const refund = await this.stripe.refunds.create(
      {
        payment_intent: input.paymentIntentId,
        amount: input.amountMinor,
        reason: 'requested_by_customer',
        // Return the platform fee in proportion: the platform keeps no fee on money given back.
        refund_application_fee: true,
        metadata: input.metadata,
      },
      { stripeAccount: input.accountId, idempotencyKey: input.idempotencyKey },
    );
    return {
      id: refund.id,
      status: providerRefundStatus(refund.status),
      failureReason: refund.failure_reason ?? null,
    };
  }

  async retrieveRefund(input: { accountId: string; refundId: string }) {
    const refund = await this.stripe.refunds.retrieve(input.refundId, undefined, {
      stripeAccount: input.accountId,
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
    const options = { stripeAccount: input.accountId };
    const id = input.transactionId.trim();
    try {
      let intentId: string | null = null;
      let paymentLinkId: string | null = null;
      if (id.startsWith('cs_')) {
        const session = await this.stripe.checkout.sessions.retrieve(id, {}, options);
        intentId =
          typeof session.payment_intent === 'string'
            ? session.payment_intent
            : (session.payment_intent?.id ?? null);
        paymentLinkId =
          typeof session.payment_link === 'string'
            ? session.payment_link
            : (session.payment_link?.id ?? null);
      } else if (id.startsWith('ch_') || id.startsWith('py_')) {
        const charge = await this.stripe.charges.retrieve(id, {}, options);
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
      const intent = await this.stripe.paymentIntents.retrieve(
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
    const created = {
      gte: Math.floor(input.from.getTime() / 1000),
      lt: Math.floor(input.to.getTime() / 1000),
    };
    const options = { stripeAccount: input.accountId };
    const [intents, refunds] = await Promise.all([
      this.stripe.paymentIntents
        .list({ created, limit: 100 }, options)
        .autoPagingToArray({ limit: RECONCILIATION_PAGE_LIMIT }),
      this.stripe.refunds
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
    const options = { stripeAccount: input.accountId };
    const payouts = await this.stripe.payouts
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
      const transactions = await this.stripe.balanceTransactions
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
    const session = await this.stripe.checkout.sessions.create(
      {
        mode: 'payment',
        allowed_payment_method_types: ['card', 'link'],
        ...(input.customerId
          ? { customer: input.customerId }
          : { customer_creation: 'always' as const }),
        payment_intent_data: {
          metadata: { family_payment_id: input.paymentId, origin: 'checkout' },
          ...(input.applicationFeeMinor
            ? { application_fee_amount: input.applicationFeeMinor }
            : {}),
        },
        success_url: input.successUrl,
        cancel_url: input.cancelUrl,
        client_reference_id: input.paymentId,
        metadata: { family_payment_id: input.paymentId },
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: input.currency.toLowerCase(),
              unit_amount: input.amountMinor,
              product_data: { name: input.description },
            },
          },
        ],
      },
      {
        stripeAccount: input.accountId,
        idempotencyKey: `family-payment:${input.paymentId}`,
      },
    );
    if (!session.url) throw new Error('Stripe returned no checkout URL');
    return { id: session.id, url: session.url };
  }

  async ensureCustomer(input: {
    accountId: string;
    billingAccountId: string;
    name?: string;
  }) {
    const customer = await this.stripe.customers.create(
      {
        ...(input.name ? { name: input.name } : {}),
        metadata: { billing_account_id: input.billingAccountId },
      },
      {
        stripeAccount: input.accountId,
        idempotencyKey: `family-customer:${input.accountId}:${input.billingAccountId}`,
      },
    );
    return customer.id;
  }

  async createSetupSession(input: {
    methodId: string;
    accountId: string;
    customerId: string;
    currency: string;
    successUrl: string;
    cancelUrl: string;
  }) {
    const session = await this.stripe.checkout.sessions.create(
      {
        mode: 'setup',
        currency: input.currency.toLowerCase(),
        allowed_payment_method_types: ['card'],
        customer: input.customerId,
        success_url: input.successUrl,
        cancel_url: input.cancelUrl,
        client_reference_id: input.methodId,
        metadata: { family_payment_method_id: input.methodId },
        setup_intent_data: { metadata: { family_payment_method_id: input.methodId } },
      },
      {
        stripeAccount: input.accountId,
        idempotencyKey: `family-payment-method:${input.methodId}`,
      },
    );
    if (!session.url) throw new Error('Stripe returned no setup URL');
    return { id: session.id, url: session.url };
  }

  async readSetupResult(input: { accountId: string; setupIntentId: string }) {
    const intent = await this.stripe.setupIntents.retrieve(
      input.setupIntentId,
      { expand: ['payment_method'] },
      { stripeAccount: input.accountId },
    );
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

  async chargeSavedMethod(input: {
    paymentId: string;
    accountId: string;
    customerId: string;
    paymentMethodId: string;
    amountMinor: number;
    currency: string;
    applicationFeeMinor?: number;
  }) {
    try {
      const intent = await this.stripe.paymentIntents.create(
        {
          amount: input.amountMinor,
          currency: input.currency.toLowerCase(),
          customer: input.customerId,
          payment_method: input.paymentMethodId,
          off_session: true,
          confirm: true,
          metadata: { family_payment_id: input.paymentId, origin: 'autopay' },
          ...(input.applicationFeeMinor
            ? { application_fee_amount: input.applicationFeeMinor }
            : {}),
        },
        {
          stripeAccount: input.accountId,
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
    await this.stripe.paymentMethods.detach(input.paymentMethodId, undefined, {
      stripeAccount: input.accountId,
    });
  }

  verifyEvent(rawBody: Buffer, signature: string): StripeConnectEvent {
    if (!this.config.webhookSecret)
      throw new Error('Stripe webhook secret is not configured');
    const event = this.stripe.webhooks.constructEvent(
      rawBody,
      signature,
      this.config.webhookSecret,
    );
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
}
