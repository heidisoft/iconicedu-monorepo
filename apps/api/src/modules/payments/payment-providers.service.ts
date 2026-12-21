import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  STRIPE_API_KEY_WEBHOOK_EVENTS,
  stripeAccountWebhookPath,
  type ConnectStripeApiKeyPayload,
  type PaymentProviderKind,
  type SetStripePublishableKeyPayload,
  type PaymentProvidersVM,
  type StripeConnectRedirectVM,
} from '@iconicedu/shared-types';
import {
  requireBillingStaff,
  type BillingPermission,
} from '@iconicedu/api/modules/billing/require-billing-staff';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { ManualPaymentProvider } from './manual-payment-provider';
import { toCheckoutStart, type CheckoutClient } from './checkout-start';
import { describePaymentProvider, type PaymentProviderRecord } from './payment-provider';
import type {
  SavedPaymentMethodEvent,
  StripeConnectAccount,
  StripeConnectEvent,
  StripeConnectGateway,
} from './stripe/stripe-connect.gateway';
import {
  StripePaymentProvider,
  stripeAccountStatus,
} from './stripe/stripe-payment-provider';
import { StripeApiKeyStore, maskApiKey } from './stripe/stripe-api-key-store';
import { STRIPE_OAUTH_CALLBACK_PATH, webOrigin, webReturnUrl } from './web-return-url';
import { recordVerifiedBookingPayment } from './verified-booking-payment';
import {
  FamilyPaymentObservers,
  PaidCheckoutObservers,
  RefundUpdateObservers,
} from './paid-checkout-observers';
import {
  recordFamilyPaymentResult,
  recordSavedPaymentMethod,
} from './verified-family-payment';

type Tx = Prisma.TransactionClient;
type Actor = { kind: 'staff'; id: string } | { kind: 'stripe' };

const OAUTH_STATE_TTL_MS = 15 * 60_000;
const STRIPE_API_KEY = /^(sk|rk)_(live|test)_[A-Za-z0-9]{16,247}$/;
const STRIPE_WEBHOOK_SECRET = /^whsec_[A-Za-z0-9+/=_-]{16,200}$/;
const STRIPE_PUBLISHABLE_KEY = /^pk_(live|test)_[A-Za-z0-9]{16,247}$/;

/**
 * An own-key academy's publishable key, checked against its secret key's mode
 * (ADR-030). Null clears it.
 */
export function checkedPublishableKey(
  value: string | null | undefined,
  livemode: boolean | null,
): string | null {
  const key = value?.trim();
  if (!key) return null;
  if (!STRIPE_PUBLISHABLE_KEY.test(key))
    throw new BadRequestException(
      'Use the publishable key (pk_live_ or pk_test_) from the same Stripe account.',
    );
  if (livemode !== null && key.startsWith('pk_live_') !== livemode)
    throw new BadRequestException(
      livemode
        ? 'Your secret key is live, so use the live publishable key (pk_live_).'
        : 'Your secret key is a test key, so use the test publishable key (pk_test_).',
    );
  return key;
}

/**
 * The web app's host to register for wallets, or null where Stripe would
 * refuse it: not https, or a local address.
 */
export function paymentMethodDomainOf(origin: URL | null): string | null {
  if (!origin || origin.protocol !== 'https:') return null;
  const host = origin.hostname.toLowerCase();
  if (host === 'localhost' || /^[\d.]+$/.test(host) || host.startsWith('[')) return null;
  return host;
}

/** Stripe refused the key: wrong, rolled, or missing a permission. */
function isStripeKeyRefusal(error: unknown) {
  const type = (error as { type?: string } | null)?.type;
  return type === 'StripeAuthenticationError' || type === 'StripePermissionError';
}
const STRIPE_TX = { timeout: 20_000, maxWait: 5_000 };

export function hashOAuthState(state: string) {
  return createHash('sha256').update(state).digest('hex');
}

function sameHash(expected: string, actual: string) {
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(actual, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

function isUniqueViolation(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

/**
 * Each organization's payment providers (REQ-029, TASK-026, ADR-008): list
 * them with status and capabilities, connect Stripe by hosted onboarding or by
 * linking an existing account, set up manual payments, turn providers off and
 * on, and keep Stripe status current from webhooks. Every change is audited.
 */
@Injectable()
export class PaymentProvidersService {
  private readonly logger = new Logger(PaymentProvidersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly stripe: StripePaymentProvider,
    private readonly manual: ManualPaymentProvider,
    @Optional() private readonly paidCheckouts?: PaidCheckoutObservers,
    @Optional() private readonly refundUpdates?: RefundUpdateObservers,
    @Optional() private readonly familyPayments?: FamilyPaymentObservers,
    @Optional() private readonly apiKeys?: StripeApiKeyStore,
  ) {}

  async list(authUserId: string, orgId: string): Promise<PaymentProvidersVM> {
    await this.authorize(authUserId, orgId, 'billing.view');
    const rows = await this.prisma.orgPaymentProvider.findMany({ where: { orgId } });
    const byKind = new Map(rows.map((row) => [row.provider, row]));
    return {
      providers: [this.stripe, this.manual].map((adapter) =>
        describePaymentProvider(adapter, byKind.get(adapter.kind) ?? null),
      ),
    };
  }

  /** Internal checkout guard. The caller must already have authorized the payer and purchase. */
  async requireStripeCheckoutAccount(orgId: string): Promise<string> {
    const unavailable = () =>
      new ServiceUnavailableException(
        'Online checkout is unavailable for this organization.',
      );
    if (!this.stripe.gateway) {
      throw unavailable();
    }
    const provider = await this.prisma.orgPaymentProvider.findUnique({
      where: { orgId_provider: { orgId, provider: 'stripe' } },
      select: { status: true, chargesEnabled: true, externalAccountId: true },
    });
    if (
      provider?.status !== 'active' ||
      !provider.chargesEnabled ||
      !provider.externalAccountId
    ) {
      throw unavailable();
    }
    const account = await this.stripe.gateway
      .retrieveAccount(provider.externalAccountId)
      .catch(() => null);
    if (
      !account ||
      account.id !== provider.externalAccountId ||
      stripeAccountStatus(account, null) !== 'active'
    ) {
      throw unavailable();
    }
    return account.id;
  }

  /** Creates (or resumes) the organization's own Standard account and returns Stripe's onboarding link. */
  async startStripeOnboarding(
    authUserId: string,
    orgId: string,
    input: { returnPath: string; refreshPath: string; country?: string },
  ): Promise<StripeConnectRedirectVM> {
    const actorId = await this.authorize(authUserId, orgId, 'billing.settings');
    const gateway = this.requireConnect();
    const origin = this.requireWebOrigin();
    const returnUrl = webReturnUrl(origin, input.returnPath);
    const refreshUrl = webReturnUrl(origin, input.refreshPath);
    if (!returnUrl || !refreshUrl)
      throw new BadRequestException('Return paths must be paths on the web app');

    const accountId = await this.prisma.$transaction(async (tx) => {
      const row = await this.lockProvider(tx, orgId, 'stripe');
      this.refuseWhileApiKey(row);
      if (row.connectionMethod === 'oauth' && row.status !== 'disconnected')
        throw new ConflictException(
          'This organization linked an existing Stripe account; manage it in Stripe.',
        );
      if (row.externalAccountId && row.status !== 'disconnected')
        return row.externalAccountId;
      // Keyed by the row and the account it replaces, so a retried click
      // reuses one account and reconnecting after a revoke creates a new one.
      const created = await gateway.createAccount(
        { orgId, country: input.country },
        `org-payment-provider:${row.id}:after:${row.externalAccountId ?? 'none'}`,
      );
      await tx.orgPaymentProvider.update({
        where: { id: row.id },
        data: {
          status: 'pending',
          externalAccountId: created.id,
          connectionMethod: 'created',
          stripePublishableKey: null,
          paymentMethodDomain: null,
          chargesEnabled: false,
          payoutsEnabled: false,
          detailsSubmitted: false,
          requirementsDue: [],
          disabledReason: null,
          oauthStateHash: null,
          oauthStateExpiresAt: null,
          statusSyncedAt: null,
        },
      });
      await this.audit(
        tx,
        orgId,
        { kind: 'staff', id: actorId },
        {
          action: 'payment_provider_stripe_account_created',
          targetId: row.id,
          reason: 'Started Stripe onboarding',
          before: { status: row.status, externalAccountId: row.externalAccountId },
          after: { status: 'pending', externalAccountId: created.id },
        },
      );
      return created.id;
    }, STRIPE_TX);

    const url = await gateway.createOnboardingLink({ accountId, returnUrl, refreshUrl });
    return { url, method: 'created' };
  }

  /** Starts linking an existing Stripe account (OAuth), keeping its history and Dashboard. */
  async startStripeOAuth(
    authUserId: string,
    orgId: string,
  ): Promise<StripeConnectRedirectVM> {
    await this.authorize(authUserId, orgId, 'billing.settings');
    const gateway = this.requireConnect();
    if (!gateway.oauthAvailable)
      throw new ServiceUnavailableException(
        'Linking an existing Stripe account is not configured.',
      );
    const origin = this.requireWebOrigin();
    const state = randomBytes(32).toString('base64url');
    await this.prisma.$transaction(async (tx) => {
      const row = await this.lockProvider(tx, orgId, 'stripe');
      this.refuseWhileApiKey(row);
      if (row.externalAccountId && row.status !== 'disconnected')
        throw new ConflictException('A Stripe account is already connected.');
      await tx.orgPaymentProvider.update({
        where: { id: row.id },
        data: {
          oauthStateHash: hashOAuthState(state),
          oauthStateExpiresAt: new Date(Date.now() + OAUTH_STATE_TTL_MS),
        },
      });
    });
    const url = gateway.oauthAuthorizeUrl({
      state,
      redirectUri: new URL(STRIPE_OAUTH_CALLBACK_PATH, origin).toString(),
    });
    return { url, method: 'oauth' };
  }

  /** Finishes linking: the state is single-use and must belong to this organization. */
  async completeStripeOAuth(
    authUserId: string,
    orgId: string,
    input: { code: string; state: string },
  ) {
    const actorId = await this.authorize(authUserId, orgId, 'billing.settings');
    const gateway = this.requireConnect();
    const rowId = await this.prisma.$transaction(async (tx) => {
      const row = await this.lockProvider(tx, orgId, 'stripe');
      const valid =
        row.oauthStateHash &&
        row.oauthStateExpiresAt &&
        row.oauthStateExpiresAt.getTime() > Date.now() &&
        sameHash(row.oauthStateHash, hashOAuthState(input.state));
      if (row.oauthStateHash)
        await tx.orgPaymentProvider.update({
          where: { id: row.id },
          data: { oauthStateHash: null, oauthStateExpiresAt: null },
        });
      return valid ? row.id : null;
    });
    if (!rowId)
      throw new BadRequestException(
        'This Stripe link has expired. Start connecting again.',
      );

    let account: StripeConnectAccount;
    try {
      const { accountId } = await gateway.exchangeOAuthCode(input.code);
      account = await gateway.retrieveAccount(accountId);
    } catch (error) {
      this.logger.warn(`Stripe OAuth exchange failed for org ${orgId}: ${String(error)}`);
      throw new BadRequestException(
        'Stripe did not accept this link. Start connecting again.',
      );
    }

    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const row = await this.lockProvider(tx, orgId, 'stripe');
        if (row.externalAccountId && row.status !== 'disconnected')
          throw new ConflictException('A Stripe account is already connected.');
        const status = stripeAccountStatus(account, null);
        await tx.orgPaymentProvider.update({
          where: { id: row.id },
          data: {
            ...this.accountFields(account),
            status,
            externalAccountId: account.id,
            connectionMethod: 'oauth',
            stripePublishableKey: null,
            paymentMethodDomain: null,
          },
        });
        await this.audit(
          tx,
          orgId,
          { kind: 'staff', id: actorId },
          {
            action: 'payment_provider_stripe_linked',
            targetId: row.id,
            reason: 'Linked an existing Stripe account',
            before: { status: row.status, externalAccountId: row.externalAccountId },
            after: { status, externalAccountId: account.id },
          },
        );
        return { status };
      });
      await this.registerPaymentDomainQuietly(orgId);
      return result;
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ConflictException(
          'This Stripe account is already connected to another organization.',
        );
      throw error;
    }
  }

  /** Reads the account from Stripe now, for staff returning from onboarding. */
  async refreshStripe(authUserId: string, orgId: string) {
    const actorId = await this.authorize(authUserId, orgId, 'billing.settings');
    const gateway = this.requireStripe();
    const row = await this.prisma.orgPaymentProvider.findUnique({
      where: { orgId_provider: { orgId, provider: 'stripe' } },
    });
    if (!row?.externalAccountId)
      throw new NotFoundException('No Stripe account is connected.');
    let account: StripeConnectAccount;
    try {
      account = await gateway.retrieveAccount(row.externalAccountId);
    } catch (error) {
      // An own key that was rolled or deleted in Stripe: payments stop until a new one is added.
      if (row.connectionMethod === 'api_key' && isStripeKeyRefusal(error)) {
        await this.markStripeDisconnected(
          row.externalAccountId,
          "Stripe no longer accepts the organization's API key",
        );
        return { status: 'disconnected' as const };
      }
      throw error;
    }
    const status = await this.syncStripeAccount(account, { kind: 'staff', id: actorId });
    if (status === 'active')
      await this.registerPaymentDomainQuietly(orgId, { force: true });
    return { status };
  }

  /** Turns Stripe off or back on here. The organization keeps its Stripe account either way. */
  async setStripeEnabled(
    authUserId: string,
    orgId: string,
    input: { enabled: boolean; reason: string },
  ) {
    const actorId = await this.authorize(authUserId, orgId, 'billing.settings');
    const gateway = input.enabled ? this.requireStripe() : null;
    const row = await this.prisma.orgPaymentProvider.findUnique({
      where: { orgId_provider: { orgId, provider: 'stripe' } },
    });
    if (!row?.externalAccountId)
      throw new NotFoundException('No Stripe account is connected.');
    if (row.status === 'disconnected')
      throw new ConflictException(
        'Stripe access was revoked. Connect the account again.',
      );
    const account = gateway ? await gateway.retrieveAccount(row.externalAccountId) : null;
    return this.prisma.$transaction(async (tx) => {
      const locked = await this.lockProvider(tx, orgId, 'stripe');
      const status = account ? stripeAccountStatus(account, null) : 'disabled';
      await tx.orgPaymentProvider.update({
        where: { id: locked.id },
        data: { status, ...(account ? this.accountFields(account) : {}) },
      });
      await this.audit(
        tx,
        orgId,
        { kind: 'staff', id: actorId },
        {
          action: input.enabled
            ? 'payment_provider_enabled'
            : 'payment_provider_disabled',
          targetId: locked.id,
          reason: input.reason.trim(),
          before: { provider: 'stripe', status: locked.status },
          after: { provider: 'stripe', status },
        },
      );
      return { status };
    });
  }

  /**
   * Self-serve Stripe with the organization's own secret or restricted key
   * (ADR-011). The key is checked against Stripe, its webhook is registered on
   * the organization's account (or staff supply a signing secret), and both are
   * stored in Vault. A Connect account still in use must be disconnected first;
   * an own key can be replaced at any time.
   */
  async connectStripeApiKey(
    authUserId: string,
    orgId: string,
    input: ConnectStripeApiKeyPayload,
  ) {
    const actorId = await this.authorize(authUserId, orgId, 'billing.settings');
    const gateway = this.requireStripe();
    const apiKeys = this.requireApiKeyStore();
    const apiKey = input.apiKey.trim();
    if (!STRIPE_API_KEY.test(apiKey))
      throw new BadRequestException(
        'Use a Stripe secret key (sk_) or restricted key (rk_), not a publishable key.',
      );
    const suppliedSecret = input.webhookSecret?.trim() || null;
    if (suppliedSecret && !STRIPE_WEBHOOK_SECRET.test(suppliedSecret))
      throw new BadRequestException('A webhook signing secret starts with whsec_.');
    const webhookUrl = suppliedSecret
      ? null
      : await this.accountWebhookUrl(orgId, input.webhookUrl);
    if (!suppliedSecret && !webhookUrl)
      throw new BadRequestException(
        'Add the webhook signing secret: the API is not on a public https address it can register.',
      );

    const current = await this.prisma.orgPaymentProvider.findUnique({
      where: { orgId_provider: { orgId, provider: 'stripe' } },
    });
    if (
      current?.externalAccountId &&
      current.connectionMethod !== 'api_key' &&
      current.status !== 'disconnected'
    )
      throw new ConflictException(
        'A Stripe Connect account is connected. Disconnect it in Stripe before using your own key.',
      );

    let inspected: Awaited<ReturnType<StripeConnectGateway['inspectApiKey']>>;
    try {
      inspected = await gateway.inspectApiKey(apiKey);
    } catch (error) {
      this.logger.warn(
        `Stripe refused an organization key for org ${orgId}: ${String(error)}`,
      );
      throw new BadRequestException(
        'Stripe did not accept this key. Check it is correct and has the permissions listed.',
      );
    }
    const { account, livemode } = inspected;
    const publishableKey = checkedPublishableKey(input.publishableKey, livemode);

    let webhook: { id: string | null; secret: string };
    if (suppliedSecret) webhook = { id: null, secret: suppliedSecret };
    else {
      try {
        webhook = await gateway.createAccountWebhook({
          apiKey,
          url: webhookUrl!,
          events: STRIPE_API_KEY_WEBHOOK_EVENTS,
        });
      } catch (error) {
        this.logger.warn(
          `Registering a Stripe webhook failed for org ${orgId}: ${String(error)}`,
        );
        throw new BadRequestException(
          'Stripe would not register the webhook. Give the key webhook write access, or add a signing secret.',
        );
      }
    }

    const previousKey =
      current?.connectionMethod === 'api_key' ? await apiKeys.apiKeyForOrg(orgId) : null;
    let previousEndpoint: string | null = null;
    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const row = await this.lockProvider(tx, orgId, 'stripe');
        if (
          row.externalAccountId &&
          row.connectionMethod !== 'api_key' &&
          row.status !== 'disconnected'
        )
          throw new ConflictException('A Stripe Connect account is connected.');
        previousEndpoint = row.webhookEndpointId ?? null;
        const apiKeySecretId = await apiKeys.put(tx, apiKey, `stripe-api-key:${row.id}`);
        const webhookSecretId = await apiKeys.put(
          tx,
          webhook.secret,
          `stripe-webhook-secret:${row.id}`,
        );
        await apiKeys.remove(tx, [row.apiKeySecretId, row.webhookSecretId]);
        const status = stripeAccountStatus(account, null);
        const apiKeyHint = maskApiKey(apiKey);
        const sameAccount = row.externalAccountId === account.id;
        await tx.orgPaymentProvider.update({
          where: { id: row.id },
          data: {
            ...this.accountFields(account),
            status,
            externalAccountId: account.id,
            connectionMethod: 'api_key',
            apiKeySecretId,
            webhookSecretId,
            webhookEndpointId: webhook.id,
            apiKeyHint,
            livemode,
            // A new key for the same account keeps the saved publishable key.
            stripePublishableKey:
              publishableKey ?? (sameAccount ? (row.stripePublishableKey ?? null) : null),
            paymentMethodDomain: sameAccount ? (row.paymentMethodDomain ?? null) : null,
            oauthStateHash: null,
            oauthStateExpiresAt: null,
          },
        });
        await this.audit(
          tx,
          orgId,
          { kind: 'staff', id: actorId },
          {
            action: 'payment_provider_stripe_api_key_connected',
            targetId: row.id,
            reason: input.reason.trim(),
            before: {
              status: row.status,
              externalAccountId: row.externalAccountId,
              apiKeyHint: row.apiKeyHint ?? null,
            },
            after: {
              status,
              externalAccountId: account.id,
              apiKeyHint,
              livemode,
              webhookManaged: Boolean(webhook.id),
              publishableKeySet: Boolean(
                publishableKey ?? (sameAccount ? row.stripePublishableKey : null),
              ),
            },
          },
        );
        return { status };
      }, STRIPE_TX);
      gateway.forgetApiKeys();
      if (previousKey && previousEndpoint && previousEndpoint !== webhook.id)
        await this.deleteWebhookQuietly(previousKey, previousEndpoint, orgId);
      await this.registerPaymentDomainQuietly(orgId);
      return result;
    } catch (error) {
      // Nothing was saved: take back the webhook this attempt registered.
      if (webhook.id) await this.deleteWebhookQuietly(apiKey, webhook.id, orgId);
      if (isUniqueViolation(error))
        throw new ConflictException(
          'This Stripe account is already connected to another organization.',
        );
      throw error;
    }
  }

  /**
   * Saves or clears an own-key academy's publishable key, so families pay on
   * our own page (ADR-030). Without one they keep Stripe's hosted page.
   */
  async setStripePublishableKey(
    authUserId: string,
    orgId: string,
    input: SetStripePublishableKeyPayload,
  ) {
    const actorId = await this.authorize(authUserId, orgId, 'billing.settings');
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockProvider(tx, orgId, 'stripe');
      if (row.connectionMethod !== 'api_key' || row.status === 'disconnected')
        throw new ConflictException(
          'Only an organization using its own Stripe key saves a publishable key.',
        );
      const publishableKey = checkedPublishableKey(
        input.publishableKey,
        row.livemode ?? null,
      );
      await tx.orgPaymentProvider.update({
        where: { id: row.id },
        data: { stripePublishableKey: publishableKey },
      });
      await this.audit(
        tx,
        orgId,
        { kind: 'staff', id: actorId },
        {
          action: publishableKey
            ? 'payment_provider_stripe_publishable_key_set'
            : 'payment_provider_stripe_publishable_key_removed',
          targetId: row.id,
          reason: input.reason.trim(),
          before: { publishableKeySet: Boolean(row.stripePublishableKey) },
          after: { publishableKeySet: Boolean(publishableKey) },
        },
      );
      return { publishableKeySet: Boolean(publishableKey) };
    });
  }

  /**
   * What the payment form loads with for this account (ADR-030), or null when
   * it can't load on our page and families use Stripe's hosted page.
   */
  async checkoutClient(orgId: string, accountId: string): Promise<CheckoutClient | null> {
    const row = await this.prisma.orgPaymentProvider.findUnique({
      where: { orgId_provider: { orgId, provider: 'stripe' } },
      select: {
        externalAccountId: true,
        connectionMethod: true,
        stripePublishableKey: true,
      },
    });
    if (!row || row.externalAccountId !== accountId) return null;
    if (row.connectionMethod === 'api_key')
      return row.stripePublishableKey
        ? { publishableKey: row.stripePublishableKey, stripeAccount: null }
        : null;
    const publishableKey = this.stripe.gateway?.platformPublishableKey ?? null;
    return publishableKey ? { publishableKey, stripeAccount: accountId } : null;
  }

  /**
   * Opens a card setup session on the academy's account for staff to mount,
   * proving the publishable key belongs to the same account as the secret key
   * (ADR-030 TASK-020). Nothing is saved: the session belongs to no family.
   */
  async testPaymentForm(authUserId: string, orgId: string) {
    await this.authorize(authUserId, orgId, 'billing.settings');
    const gateway = this.requireStripe();
    const row = await this.prisma.orgPaymentProvider.findUnique({
      where: { orgId_provider: { orgId, provider: 'stripe' } },
      select: { externalAccountId: true, connectionMethod: true, status: true },
    });
    if (!row?.externalAccountId || row.status === 'disconnected')
      throw new NotFoundException('No Stripe account is connected.');
    const client = await this.checkoutClient(orgId, row.externalAccountId);
    if (!client)
      throw new ConflictException(
        row.connectionMethod === 'api_key'
          ? 'Add a publishable key first.'
          : 'The payment form is not available on this server yet.',
      );
    if (!gateway.createFormTestSession)
      throw new ServiceUnavailableException('Stripe is not configured.');
    const handle = await gateway.createFormTestSession({
      accountId: row.externalAccountId,
    });
    return toCheckoutStart(handle, client);
  }

  /**
   * Registers the web app's host on the academy's account, so Apple Pay and
   * other wallets show in the form on our page. Payments work without it, so a
   * failure is logged, not raised. Skipped when this host is already recorded,
   * unless forced (Refresh status).
   */
  private async registerPaymentDomainQuietly(
    orgId: string,
    options?: { force?: boolean },
  ) {
    const gateway = this.stripe.gateway;
    const domain = paymentMethodDomainOf(webOrigin());
    if (!gateway?.registerPaymentMethodDomain || !domain) return;
    const row = await this.prisma.orgPaymentProvider.findUnique({
      where: { orgId_provider: { orgId, provider: 'stripe' } },
      select: { id: true, externalAccountId: true, paymentMethodDomain: true },
    });
    if (!row?.externalAccountId) return;
    if (!options?.force && row.paymentMethodDomain === domain) return;
    try {
      await gateway.registerPaymentMethodDomain({
        accountId: row.externalAccountId,
        domain,
      });
      await this.prisma.orgPaymentProvider.updateMany({
        where: { id: row.id, externalAccountId: row.externalAccountId },
        data: { paymentMethodDomain: domain },
      });
    } catch (error) {
      this.logger.warn(
        `Registering the payment domain failed for org ${orgId}: ${String(error)}`,
      );
    }
  }

  /** Stops using the organization's own key: payments stop, the key and webhook are removed. */
  async removeStripeApiKey(authUserId: string, orgId: string, input: { reason: string }) {
    const actorId = await this.authorize(authUserId, orgId, 'billing.settings');
    const apiKeys = this.requireApiKeyStore();
    const apiKey = await apiKeys.apiKeyForOrg(orgId);
    const endpoint = await this.prisma.$transaction(async (tx) => {
      const row = await this.lockProvider(tx, orgId, 'stripe');
      if (row.connectionMethod !== 'api_key')
        throw new NotFoundException('This organization does not use its own Stripe key.');
      await apiKeys.remove(tx, [row.apiKeySecretId, row.webhookSecretId]);
      await tx.orgPaymentProvider.update({
        where: { id: row.id },
        data: {
          status: 'disconnected',
          chargesEnabled: false,
          payoutsEnabled: false,
          apiKeySecretId: null,
          webhookSecretId: null,
          webhookEndpointId: null,
          statusSyncedAt: new Date(),
        },
      });
      await this.audit(
        tx,
        orgId,
        { kind: 'staff', id: actorId },
        {
          action: 'payment_provider_stripe_api_key_removed',
          targetId: row.id,
          reason: input.reason.trim(),
          before: { status: row.status, apiKeyHint: row.apiKeyHint ?? null },
          after: { status: 'disconnected' },
        },
      );
      return row.webhookEndpointId ?? null;
    });
    this.stripe.gateway?.forgetApiKeys();
    if (apiKey && endpoint) await this.deleteWebhookQuietly(apiKey, endpoint, orgId);
    return { status: 'disconnected' as const };
  }

  /**
   * A webhook from an organization's own Stripe account, verified with that
   * organization's signing secret and handled like a Connect event.
   */
  async handleAccountWebhook(orgRef: string, rawBody: Buffer, signature: string) {
    const gateway = this.requireStripe();
    const orgId = await this.resolveOrgRef(orgRef);
    const webhook = orgId ? await this.requireApiKeyStore().webhookForOrg(orgId) : null;
    if (!webhook) throw new NotFoundException('No Stripe webhook is set up here.');
    let event: StripeConnectEvent;
    try {
      event = gateway.verifyAccountEvent(rawBody, signature, webhook);
    } catch {
      throw new BadRequestException('Invalid Stripe signature');
    }
    return this.handleStripeEvent(event);
  }

  /**
   * The webhook URL to register, only when it is this organization's path (by
   * slug or id) on a public https address.
   */
  private async accountWebhookUrl(orgId: string, candidate: string | undefined) {
    if (!candidate) return null;
    let url: URL;
    try {
      url = new URL(candidate);
    } catch {
      return null;
    }
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    )
      return null;
    const org = await this.prisma.$queryRaw<Array<{ slug: string | null }>>`
      select slug from public.orgs where id = ${orgId}::uuid
    `;
    const paths = [orgId, org[0]?.slug]
      .filter((ref): ref is string => Boolean(ref))
      .map((ref) => stripeAccountWebhookPath(ref));
    return paths.some((path) => url.pathname.endsWith(path)) ? url.toString() : null;
  }

  /** An organization id from a webhook path segment: its id or its URL slug. */
  private async resolveOrgRef(orgRef: string): Promise<string | null> {
    const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(orgRef);
    const [row] = uuid
      ? await this.prisma.$queryRaw<Array<{ id: string }>>`
          select id from public.orgs where id = ${orgRef}::uuid and deleted_at is null`
      : await this.prisma.$queryRaw<Array<{ id: string }>>`
          select id from public.orgs where slug = ${orgRef} and deleted_at is null`;
    return row?.id ?? null;
  }

  private async deleteWebhookQuietly(apiKey: string, endpointId: string, orgId: string) {
    await this.stripe.gateway
      ?.deleteAccountWebhook({ apiKey, endpointId })
      .catch((error: unknown) =>
        this.logger.warn(
          `Removing Stripe webhook for org ${orgId} failed: ${String(error)}`,
        ),
      );
  }

  private requireApiKeyStore() {
    if (!this.apiKeys)
      throw new ServiceUnavailableException('Stripe keys are unavailable.');
    return this.apiKeys;
  }

  /** Bank transfer, cash and phone payments, with the instructions families see. */
  async configureManual(
    authUserId: string,
    orgId: string,
    input: { enabled: boolean; paymentInstructions?: string; reason: string },
  ) {
    const actorId = await this.authorize(authUserId, orgId, 'billing.settings');
    const instructions = input.paymentInstructions?.trim() || null;
    if (input.enabled && !instructions)
      throw new BadRequestException('Add the payment instructions families will see');
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockProvider(tx, orgId, 'manual');
      const status = input.enabled ? 'active' : 'disabled';
      const paymentInstructions = instructions ?? row.paymentInstructions;
      await tx.orgPaymentProvider.update({
        where: { id: row.id },
        data: { status, paymentInstructions, statusSyncedAt: new Date() },
      });
      await this.audit(
        tx,
        orgId,
        { kind: 'staff', id: actorId },
        {
          action: 'payment_provider_manual_configured',
          targetId: row.id,
          reason: input.reason.trim(),
          before: { status: row.status, paymentInstructions: row.paymentInstructions },
          after: { status, paymentInstructions },
        },
      );
      return { status };
    });
  }

  /**
   * Handles a verified Stripe Connect event. Events arrive at least once and
   * out of order, so each is recorded first and skipped once processed, and
   * account changes re-read the account rather than trusting the payload.
   */
  async handleStripeEvent(event: StripeConnectEvent) {
    const gateway = this.requireStripe();
    await this.prisma.$executeRaw`
      insert into public.payment_provider_events (provider, event_id, event_type, external_account_id)
      values ('stripe', ${event.id}, ${event.type}, ${event.accountId})
      on conflict (provider, event_id) do nothing
    `;
    const recorded = await this.prisma.paymentProviderEvent.findUnique({
      where: { provider_eventId: { provider: 'stripe', eventId: event.id } },
    });
    if (recorded?.processedAt) return { duplicate: true };

    if (event.accountId && event.paidBookingCheckout) {
      await recordVerifiedBookingPayment(
        this.prisma,
        event.accountId,
        event.paidBookingCheckout,
      );
    } else if (event.accountId && event.familyPayment) {
      const { accountId, familyPayment } = event;
      await this.prisma.$transaction((tx) =>
        recordFamilyPaymentResult(tx, accountId, familyPayment),
      );
    } else if (event.accountId && event.savedPaymentMethod) {
      await this.saveCard(event.accountId, event.savedPaymentMethod);
    } else if (event.accountId && event.type === 'account.updated') {
      const known = await this.prisma.orgPaymentProvider.findFirst({
        where: { provider: 'stripe', externalAccountId: event.accountId },
        select: { id: true },
      });
      if (known)
        await this.syncStripeAccount(await gateway.retrieveAccount(event.accountId), {
          kind: 'stripe',
        });
    } else if (event.accountId && event.type === 'account.application.deauthorized') {
      await this.markStripeDisconnected(event.accountId);
    }

    // A booking payment can save its card too. The booking settles first and
    // whatever happens to the card; a failure then leaves the event unprocessed,
    // so Stripe sends it again (recording and settling are safe to repeat).
    if (event.accountId && event.paidBookingCheckout && event.savedPaymentMethod) {
      await this.paidCheckouts?.notify(event.paidBookingCheckout.attemptId);
      await this.saveCard(event.accountId, event.savedPaymentMethod);
    }

    await this.prisma.paymentProviderEvent.update({
      where: { provider_eventId: { provider: 'stripe', eventId: event.id } },
      data: { processedAt: new Date() },
    });
    // The payment is recorded; settling it (credit, booking) is the observers' job.
    if (event.accountId && event.paidBookingCheckout && !event.savedPaymentMethod)
      await this.paidCheckouts?.notify(event.paidBookingCheckout.attemptId);
    if (event.accountId && event.refundUpdate)
      await this.refundUpdates?.notify(event.refundUpdate);
    if (event.accountId && event.familyPayment)
      await this.familyPayments?.notify(event.familyPayment);
    return { duplicate: false };
  }

  private async saveCard(accountId: string, saved: SavedPaymentMethodEvent) {
    const gateway = this.requireStripe();
    const card =
      'setupIntentId' in saved
        ? await gateway.readSetupResult({ accountId, setupIntentId: saved.setupIntentId })
        : await gateway.readPaymentCard({
            accountId,
            paymentIntentId: saved.paymentIntentId,
          });
    await recordSavedPaymentMethod(this.prisma, accountId, saved, card);
  }

  private async syncStripeAccount(account: StripeConnectAccount, actor: Actor) {
    return this.prisma.$transaction(async (tx) => {
      const [row] = await tx.$queryRaw<
        Array<{ id: string; orgId: string; status: string }>
      >`
        select id, org_id as "orgId", status
          from public.org_payment_providers
         where provider = 'stripe' and external_account_id = ${account.id}
         for update
      `;
      if (!row) return null;
      const status = stripeAccountStatus(account, row.status);
      await tx.orgPaymentProvider.update({
        where: { id: row.id },
        data: { status, ...this.accountFields(account) },
      });
      if (status !== row.status)
        await this.audit(tx, row.orgId, actor, {
          action: 'payment_provider_status_changed',
          targetId: row.id,
          reason:
            actor.kind === 'stripe'
              ? 'Stripe account updated'
              : 'Staff refreshed Stripe status',
          before: { provider: 'stripe', status: row.status },
          after: {
            provider: 'stripe',
            status,
            requirementsDue: account.requirementsDue,
            disabledReason: account.disabledReason,
          },
        });
      return status;
    });
  }

  private async markStripeDisconnected(
    accountId: string,
    reason = 'The organization revoked platform access in Stripe',
  ) {
    await this.prisma.$transaction(async (tx) => {
      const [row] = await tx.$queryRaw<
        Array<{ id: string; orgId: string; status: string }>
      >`
        select id, org_id as "orgId", status
          from public.org_payment_providers
         where provider = 'stripe' and external_account_id = ${accountId}
         for update
      `;
      if (!row || row.status === 'disconnected') return;
      await tx.orgPaymentProvider.update({
        where: { id: row.id },
        data: {
          status: 'disconnected',
          chargesEnabled: false,
          payoutsEnabled: false,
          statusSyncedAt: new Date(),
        },
      });
      await this.audit(
        tx,
        row.orgId,
        { kind: 'stripe' },
        {
          action: 'payment_provider_status_changed',
          targetId: row.id,
          reason,
          before: { provider: 'stripe', status: row.status },
          after: { provider: 'stripe', status: 'disconnected' },
        },
      );
    });
  }

  private accountFields(account: StripeConnectAccount) {
    return {
      chargesEnabled: account.chargesEnabled,
      payoutsEnabled: account.payoutsEnabled,
      detailsSubmitted: account.detailsSubmitted,
      requirementsDue: account.requirementsDue,
      disabledReason: account.disabledReason,
      statusSyncedAt: new Date(),
    };
  }

  /** The organization's row for a provider, created if missing, locked for this transaction. */
  private async lockProvider(tx: Tx, orgId: string, provider: PaymentProviderKind) {
    await tx.$executeRaw`
      insert into public.org_payment_providers (org_id, provider, status)
      values (${orgId}::uuid, ${provider}, ${provider === 'manual' ? 'disabled' : 'pending'})
      on conflict (org_id, provider) do nothing
    `;
    const [row] = await tx.$queryRaw<
      Array<
        PaymentProviderRecord & {
          oauthStateHash: string | null;
          oauthStateExpiresAt: Date | null;
          apiKeySecretId: string | null;
          webhookSecretId: string | null;
          paymentMethodDomain: string | null;
        }
      >
    >`
      select id, provider, status, external_account_id as "externalAccountId",
             connection_method as "connectionMethod", charges_enabled as "chargesEnabled",
             payouts_enabled as "payoutsEnabled", requirements_due as "requirementsDue",
             disabled_reason as "disabledReason", payment_instructions as "paymentInstructions",
             status_synced_at as "statusSyncedAt", oauth_state_hash as "oauthStateHash",
             oauth_state_expires_at as "oauthStateExpiresAt",
             api_key_secret_id as "apiKeySecretId", webhook_secret_id as "webhookSecretId",
             webhook_endpoint_id as "webhookEndpointId", api_key_hint as "apiKeyHint",
             livemode, stripe_publishable_key as "stripePublishableKey",
             payment_method_domain as "paymentMethodDomain"
        from public.org_payment_providers
       where org_id = ${orgId}::uuid and provider = ${provider}
       for update
    `;
    return row!;
  }

  private async audit(
    tx: Tx,
    orgId: string,
    actor: Actor,
    entry: {
      action: string;
      targetId: string;
      reason: string;
      before: Prisma.InputJsonObject;
      after: Prisma.InputJsonObject;
    },
  ) {
    await tx.billingAuditEvent.create({
      data: {
        orgId,
        actorKind: actor.kind,
        actorId: actor.kind === 'staff' ? actor.id : null,
        action: entry.action,
        targetId: entry.targetId,
        reason: entry.reason,
        requestSource: actor.kind === 'stripe' ? 'stripe-webhook' : 'billing-api',
        beforeValues: entry.before,
        afterValues: entry.after,
      },
    });
  }

  private async authorize(
    authUserId: string,
    orgId: string,
    permission: BillingPermission,
  ) {
    const actorId = await requireBillingStaff(authUserId, orgId, permission);
    return actorId;
  }

  private requireStripe(): StripeConnectGateway {
    if (!this.stripe.gateway)
      throw new ServiceUnavailableException('Stripe is not configured.');
    return this.stripe.gateway;
  }

  /** Connect onboarding and OAuth need the platform's own Stripe key. */
  private requireConnect(): StripeConnectGateway {
    const gateway = this.requireStripe();
    if (!gateway.platformAvailable)
      throw new ServiceUnavailableException(
        'Stripe Connect is not set up on this platform. Connect with your own Stripe API key instead.',
      );
    return gateway;
  }

  private refuseWhileApiKey(row: { connectionMethod: string | null; status: string }) {
    if (row.connectionMethod === 'api_key' && row.status !== 'disconnected')
      throw new ConflictException(
        'This organization uses its own Stripe API key. Remove it before connecting another way.',
      );
  }

  private requireWebOrigin() {
    const origin = webOrigin();
    if (!origin)
      throw new ServiceUnavailableException('Payment settings are not configured.');
    return origin;
  }
}
