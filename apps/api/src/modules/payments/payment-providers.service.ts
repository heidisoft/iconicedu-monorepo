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
  platformFeatureFlagKeys,
  type PaymentProviderKind,
  type PaymentProvidersVM,
  type StripeConnectRedirectVM,
} from '@iconicedu/shared-types';
import { evaluateApiBooleanFlag } from '@iconicedu/api/lib/flags/posthog-openfeature';
import { requireBillingStaff } from '@iconicedu/api/modules/billing/require-billing-staff';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { ManualPaymentProvider } from './manual-payment-provider';
import { describePaymentProvider, type PaymentProviderRecord } from './payment-provider';
import type {
  StripeConnectAccount,
  StripeConnectEvent,
  StripeConnectGateway,
} from './stripe/stripe-connect.gateway';
import {
  StripePaymentProvider,
  stripeAccountStatus,
} from './stripe/stripe-payment-provider';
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
  ) {}

  async list(authUserId: string, orgId: string): Promise<PaymentProvidersVM> {
    await this.authorize(authUserId, orgId);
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
    if (!(await this.paymentProvidersEnabled(orgId)) || !this.stripe.gateway) {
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
    const actorId = await this.authorize(authUserId, orgId);
    const gateway = this.requireStripe();
    const origin = this.requireWebOrigin();
    const returnUrl = webReturnUrl(origin, input.returnPath);
    const refreshUrl = webReturnUrl(origin, input.refreshPath);
    if (!returnUrl || !refreshUrl)
      throw new BadRequestException('Return paths must be paths on the web app');

    const accountId = await this.prisma.$transaction(async (tx) => {
      const row = await this.lockProvider(tx, orgId, 'stripe');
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
    await this.authorize(authUserId, orgId);
    const gateway = this.requireStripe();
    if (!gateway.oauthAvailable)
      throw new ServiceUnavailableException(
        'Linking an existing Stripe account is not configured.',
      );
    const origin = this.requireWebOrigin();
    const state = randomBytes(32).toString('base64url');
    await this.prisma.$transaction(async (tx) => {
      const row = await this.lockProvider(tx, orgId, 'stripe');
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
    const actorId = await this.authorize(authUserId, orgId);
    const gateway = this.requireStripe();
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
      return await this.prisma.$transaction(async (tx) => {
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
    const actorId = await this.authorize(authUserId, orgId);
    const gateway = this.requireStripe();
    const row = await this.prisma.orgPaymentProvider.findUnique({
      where: { orgId_provider: { orgId, provider: 'stripe' } },
    });
    if (!row?.externalAccountId)
      throw new NotFoundException('No Stripe account is connected.');
    const account = await gateway.retrieveAccount(row.externalAccountId);
    const status = await this.syncStripeAccount(account, { kind: 'staff', id: actorId });
    return { status };
  }

  /** Turns Stripe off or back on here. The organization keeps its Stripe account either way. */
  async setStripeEnabled(
    authUserId: string,
    orgId: string,
    input: { enabled: boolean; reason: string },
  ) {
    const actorId = await this.authorize(authUserId, orgId);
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

  /** Bank transfer, cash and phone payments, with the instructions families see. */
  async configureManual(
    authUserId: string,
    orgId: string,
    input: { enabled: boolean; paymentInstructions?: string; reason: string },
  ) {
    const actorId = await this.authorize(authUserId, orgId);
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
      const card = await gateway.readSetupResult({
        accountId: event.accountId,
        setupIntentId: event.savedPaymentMethod.setupIntentId,
      });
      await recordSavedPaymentMethod(
        this.prisma,
        event.accountId,
        event.savedPaymentMethod,
        card,
      );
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

    await this.prisma.paymentProviderEvent.update({
      where: { provider_eventId: { provider: 'stripe', eventId: event.id } },
      data: { processedAt: new Date() },
    });
    // The payment is recorded; settling it (credit, booking) is the observers' job.
    if (event.accountId && event.paidBookingCheckout)
      await this.paidCheckouts?.notify(event.paidBookingCheckout.attemptId);
    if (event.accountId && event.refundUpdate)
      await this.refundUpdates?.notify(event.refundUpdate);
    if (event.accountId && event.familyPayment)
      await this.familyPayments?.notify(event.familyPayment);
    return { duplicate: false };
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

  private async markStripeDisconnected(accountId: string) {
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
          reason: 'The organization revoked platform access in Stripe',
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
        }
      >
    >`
      select id, provider, status, external_account_id as "externalAccountId",
             connection_method as "connectionMethod", charges_enabled as "chargesEnabled",
             payouts_enabled as "payoutsEnabled", requirements_due as "requirementsDue",
             disabled_reason as "disabledReason", payment_instructions as "paymentInstructions",
             status_synced_at as "statusSyncedAt", oauth_state_hash as "oauthStateHash",
             oauth_state_expires_at as "oauthStateExpiresAt"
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

  private async authorize(authUserId: string, orgId: string) {
    const actorId = await requireBillingStaff(authUserId, orgId);
    if (!(await this.paymentProvidersEnabled(orgId))) {
      throw new NotFoundException('Payment settings are not available yet.');
    }
    return actorId;
  }

  private paymentProvidersEnabled(orgId: string) {
    return evaluateApiBooleanFlag({
      flagKey: platformFeatureFlagKeys.enablePaymentProviders,
      distinctId: `org:${orgId}`,
      personProperties: { org_id: orgId },
    });
  }

  private requireStripe(): StripeConnectGateway {
    if (!this.stripe.gateway)
      throw new ServiceUnavailableException('Stripe is not configured.');
    return this.stripe.gateway;
  }

  private requireWebOrigin() {
    const origin = webOrigin();
    if (!origin)
      throw new ServiceUnavailableException('Payment settings are not configured.');
    return origin;
  }
}
