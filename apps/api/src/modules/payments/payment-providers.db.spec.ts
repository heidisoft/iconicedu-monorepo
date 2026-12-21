/**
 * Payment providers against a real Postgres with the Supabase migrations
 * applied, and a fake Stripe gateway. Opt in with a disposable local database:
 *
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm --filter api exec jest payment-providers.db
 *
 * Audit rows are append-only, so cleanup turns triggers off for its own
 * transaction (local superuser only) to remove the fixture organizations.
 */
import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { ManualPaymentProvider } from './manual-payment-provider';
import { PaymentProvidersService } from './payment-providers.service';
import { StripeApiKeyStore } from './stripe/stripe-api-key-store';
import type {
  StripeConnectAccount,
  StripeConnectGateway,
} from './stripe/stripe-connect.gateway';
import { StripePaymentProvider } from './stripe/stripe-payment-provider';

const mockStaffAccountId = randomUUID();
jest.mock('@iconicedu/api/modules/billing/require-billing-staff', () => ({
  requireBillingStaff: jest.fn(() => Promise.resolve(mockStaffAccountId)),
}));

const databaseUrl = process.env.LEDGER_TEST_DATABASE_URL;
const describeDb = databaseUrl ? describe : describe.skip;

class FakeStripe implements StripeConnectGateway {
  createBookingCheckoutSession(): never {
    throw new Error('not used');
  }
  expireCheckoutSession(): never {
    throw new Error('not used');
  }
  readPaymentCard(): never {
    throw new Error('not used');
  }
  openCheckoutSession(): never {
    throw new Error('not used');
  }
  createRefund(): never {
    throw new Error('not used');
  }
  retrieveRefund(): never {
    throw new Error('not used');
  }
  retrieveAccount(accountId: string) {
    return Promise.resolve(
      this.accounts.get(accountId) ?? {
        id: accountId,
        chargesEnabled: true,
        payoutsEnabled: true,
        detailsSubmitted: true,
        requirementsDue: [],
        disabledReason: null,
      },
    );
  }
  accounts = new Map<string, StripeConnectAccount>();
  ownAccountId = 'acct_own_key';
  webhooks: Array<{ url: string; events: readonly string[] }> = [];
  deletedWebhooks: string[] = [];
  forgotten = 0;
  inspectApiKey(apiKey: string) {
    if (apiKey.endsWith('REFUSED0')) return Promise.reject(new Error('Invalid API Key'));
    return Promise.resolve({
      account: this.accounts.get(this.ownAccountId) ?? {
        id: this.ownAccountId,
        chargesEnabled: true,
        payoutsEnabled: true,
        detailsSubmitted: true,
        requirementsDue: [],
        disabledReason: null,
      },
      livemode: !apiKey.includes('_test_'),
    });
  }
  createAccountWebhook(input: { url: string; events: readonly string[] }) {
    this.webhooks.push(input);
    return Promise.resolve({
      id: `we_${this.webhooks.length}`,
      secret: `whsec_created_${this.webhooks.length}abcdefghijklmnop`,
    });
  }
  deleteAccountWebhook(input: { endpointId: string }) {
    this.deletedWebhooks.push(input.endpointId);
    return Promise.resolve();
  }
  verifyAccountEvent(
    _body: Buffer,
    signature: string,
    input: { webhookSecret: string; accountId: string },
  ) {
    if (signature !== input.webhookSecret) throw new Error('bad signature');
    return {
      id: `evt_spec_${randomUUID()}`,
      type: 'account.updated',
      accountId: input.accountId,
    };
  }
  forgetApiKeys() {
    this.forgotten += 1;
  }
  formTests: string[] = [];
  createFormTestSession(input: { accountId: string }) {
    this.formTests.push(input.accountId);
    return Promise.resolve({
      id: 'cs_test_form',
      url: null,
      clientSecret: 'cs_test_form_secret_x',
    });
  }
}

describeDb('payment providers (database)', () => {
  let prisma: PrismaClient;
  let stripe: FakeStripe;
  let service: PaymentProvidersService;
  const orgs = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const user = randomUUID();
  beforeAll(async () => {
    process.env.WEB_URL = 'https://academy.example.invalid';
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
    for (const org of orgs)
      await prisma.$executeRaw`insert into public.orgs (id, name, slug) values (${org}::uuid, 'Payments spec', ${'payments-spec-' + org})`;
  });

  beforeEach(() => {
    stripe = new FakeStripe();
    service = new PaymentProvidersService(
      prisma as unknown as PrismaService,
      new StripePaymentProvider(stripe),
      new ManualPaymentProvider(),
      undefined,
      undefined,
      undefined,
      new StripeApiKeyStore(prisma as unknown as PrismaService),
    );
  });

  afterAll(async () => {
    delete process.env.WEB_URL;
    try {
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`set local session_replication_role = replica`;
        await tx.$executeRaw`delete from public.billing_audit_events where org_id = any(${orgs}::uuid[])`;
        await tx.$executeRaw`delete from vault.secrets where id in (
          select api_key_secret_id from public.org_payment_providers where org_id = any(${orgs}::uuid[])
          union select webhook_secret_id from public.org_payment_providers where org_id = any(${orgs}::uuid[]))`;
        await tx.$executeRaw`delete from public.org_payment_providers where org_id = any(${orgs}::uuid[])`;
        await tx.$executeRaw`delete from public.payment_provider_events where event_id like 'evt_spec_%'`;
        await tx.$executeRaw`delete from public.orgs where id = any(${orgs}::uuid[])`;
      });
    } finally {
      await prisma.$disconnect();
    }
  });

  async function stripeRow(org: string) {
    return prisma.orgPaymentProvider.findUniqueOrThrow({
      where: { orgId_provider: { orgId: org, provider: 'stripe' } },
    });
  }

  async function auditActions(org: string) {
    const rows = await prisma.billingAuditEvent.findMany({
      where: { orgId: org },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((row) => `${row.actorKind}:${row.action}`);
  }

  it('lists both providers before anything is set up', async () => {
    const result = await service.list(user, orgs[0]!);
    expect(result.providers.map((p) => [p.provider, p.status, p.available])).toEqual([
      ['stripe', 'not_connected', true],
      ['manual', 'not_connected', true],
    ]);
  });

  const ownKey = () => ({
    reason: 'Use our own Stripe account',
    apiKey: 'rk_test_abcdefghijklmnop1234',
    webhookSecret: 'whsec_from_dashboard_0123456789',
  });

  it('becomes active from a webhook once Stripe enables charges, and records each event once', async () => {
    const org = orgs[0]!;
    stripe.ownAccountId = 'acct_org_zero';
    stripe.accounts.set('acct_org_zero', {
      id: 'acct_org_zero',
      chargesEnabled: false,
      payoutsEnabled: false,
      detailsSubmitted: false,
      requirementsDue: ['external_account'],
      disabledReason: null,
    });
    await expect(service.connectStripeApiKey(user, org, ownKey())).resolves.toEqual({
      status: 'pending',
    });
    stripe.accounts.set('acct_org_zero', {
      id: 'acct_org_zero',
      chargesEnabled: true,
      payoutsEnabled: true,
      detailsSubmitted: true,
      requirementsDue: [],
      disabledReason: null,
    });
    const event = {
      id: `evt_spec_${randomUUID()}`,
      type: 'account.updated',
      accountId: 'acct_org_zero',
    };
    await expect(service.handleStripeEvent(event)).resolves.toEqual({ duplicate: false });
    await expect(service.handleStripeEvent(event)).resolves.toEqual({ duplicate: true });
    expect((await stripeRow(org)).status).toBe('active');
    await expect(service.requireStripeCheckoutAccount(org)).resolves.toBe(
      'acct_org_zero',
    );
    await expect(service.requireStripeCheckoutAccount(orgs[1]!)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    stripe.accounts.set('acct_org_zero', {
      ...stripe.accounts.get('acct_org_zero')!,
      chargesEnabled: false,
    });
    await expect(service.requireStripeCheckoutAccount(org)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(await auditActions(org)).toEqual([
      'staff:payment_provider_stripe_api_key_connected',
      'stripe:payment_provider_status_changed',
    ]);
  });

  it('stays off after staff turn Stripe off, whatever Stripe reports, until turned back on', async () => {
    const org = orgs[0]!;
    await service.setStripeEnabled(user, org, {
      enabled: false,
      reason: 'Pausing card payments',
    });
    const row = await stripeRow(org);
    await service.handleStripeEvent({
      id: `evt_spec_${randomUUID()}`,
      type: 'account.updated',
      accountId: row.externalAccountId,
    });
    expect((await stripeRow(org)).status).toBe('disabled');
    await expect(
      service.setStripeEnabled(user, org, { enabled: true, reason: 'Resuming' }),
    ).resolves.toEqual({ status: 'active' });
  });

  it('refuses one Stripe account for two organizations', async () => {
    stripe.ownAccountId = 'acct_org_zero';
    await expect(service.connectStripeApiKey(user, orgs[1]!, ownKey())).rejects.toThrow(
      'already connected to another organization',
    );
  });

  it('replaces a retired Stripe Connect connection with the organization’s own key (ADR-030)', async () => {
    const org = orgs[1]!;
    await prisma.$executeRaw`insert into public.org_payment_providers
        (org_id, provider, status, external_account_id, connection_method)
      values (${org}::uuid, 'stripe', 'disconnected', 'acct_retired_connect', 'created')`;
    await expect(
      prisma.$executeRaw`update public.org_payment_providers set status = 'pending'
        where org_id = ${org}::uuid and provider = 'stripe'`,
    ).rejects.toThrow('org_payment_providers_own_key_only');
    stripe.ownAccountId = 'acct_org_one';
    await expect(service.connectStripeApiKey(user, org, ownKey())).resolves.toEqual({
      status: 'active',
    });
    expect(await stripeRow(org)).toMatchObject({
      connectionMethod: 'api_key',
      externalAccountId: 'acct_org_one',
      status: 'active',
    });
  });

  it('turns on manual payments only with instructions for families', async () => {
    const org = orgs[1]!;
    await expect(
      service.configureManual(user, org, { enabled: true, reason: 'Bank transfers' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await service.configureManual(user, org, {
      enabled: true,
      paymentInstructions: 'Transfer to account 000 with your family reference.',
      reason: 'Bank transfers',
    });
    await service.configureManual(user, org, {
      enabled: false,
      reason: 'Cards only now',
    });
    const manual = (await service.list(user, org)).providers.find(
      (p) => p.provider === 'manual',
    );
    expect(manual).toMatchObject({
      status: 'disabled',
      paymentInstructions: 'Transfer to account 000 with your family reference.',
    });
  });

  it('connects with the organization’s own key, kept in Vault, and registers its webhook', async () => {
    const org = orgs[2]!;
    const key = 'rk_test_abcdefghijklmnop1234';
    const base = { reason: 'Use our own Stripe account' };
    await expect(
      service.connectStripeApiKey(user, org, {
        ...base,
        apiKey: 'pk_test_abcdefghijklmnop',
      }),
    ).rejects.toThrow('not a publishable key');
    // A webhook URL must be this organization's path on https.
    await expect(
      service.connectStripeApiKey(user, org, {
        ...base,
        apiKey: key,
        webhookUrl: `https://api.example.invalid/${orgs[1]}/webhooks/stripe/accounts`,
      }),
    ).rejects.toThrow('webhook signing secret');
    await expect(
      service.connectStripeApiKey(user, org, {
        ...base,
        apiKey: 'rk_test_abcdefghijklREFUSED0',
        webhookUrl: `https://api.example.invalid/${org}/webhooks/stripe/accounts`,
      }),
    ).rejects.toThrow('did not accept this key');

    await expect(
      service.connectStripeApiKey(user, org, {
        ...base,
        apiKey: key,
        webhookUrl: `https://api.example.invalid/${org}/webhooks/stripe/accounts`,
      }),
    ).resolves.toEqual({ status: 'active' });
    expect(stripe.webhooks).toHaveLength(1);
    expect(stripe.webhooks[0]!.events).toContain('checkout.session.completed');
    // The organization's URL slug works as well as its id.
    await expect(
      service.connectStripeApiKey(user, org, {
        ...base,
        apiKey: key,
        webhookUrl: `https://api.example.invalid/payments-spec-${org}/webhooks/stripe/accounts`,
      }),
    ).resolves.toEqual({ status: 'active' });
    expect(stripe.webhooks.map((hook) => hook.url)).toEqual([
      `https://api.example.invalid/${org}/webhooks/stripe/accounts`,
      `https://api.example.invalid/payments-spec-${org}/webhooks/stripe/accounts`,
    ]);
    expect(stripe.deletedWebhooks).toEqual(['we_1']);
    const row = await stripeRow(org);
    expect(row).toMatchObject({
      connectionMethod: 'api_key',
      externalAccountId: 'acct_own_key',
      apiKeyHint: 'rk_test_…1234',
      livemode: false,
      applicationFeeBasisPoints: 0,
      stripePublishableKey: null,
    });
    // The key is in Vault, encrypted at rest, and only the gateway reads it back.
    const store = new StripeApiKeyStore(prisma as unknown as PrismaService);
    await expect(store.apiKeyForAccount('acct_own_key')).resolves.toBe(key);
    const [stored] = await prisma.$queryRaw<Array<{ secret: string }>>`
      select secret from vault.secrets where id = ${row.apiKeySecretId}::uuid`;
    expect(stored!.secret).not.toContain('abcdefghijklmnop');
    const [audit] = await prisma.billingAuditEvent.findMany({
      where: { orgId: org, action: 'payment_provider_stripe_api_key_connected' },
    });
    expect(JSON.stringify(audit)).not.toContain('abcdefghijklmnop');

    // Its webhook is verified with its own secret.
    await expect(
      service.handleAccountWebhook(org, Buffer.from('{}'), 'whsec_wrong'),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.handleAccountWebhook(
        `payments-spec-${org}`,
        Buffer.from('{}'),
        'whsec_created_2abcdefghijklmnop',
      ),
    ).resolves.toEqual({ duplicate: false });
    await expect(
      service.handleAccountWebhook(
        org,
        Buffer.from('{}'),
        'whsec_created_2abcdefghijklmnop',
      ),
    ).resolves.toEqual({ duplicate: false });

    // Replacing the key with a supplied signing secret drops the old secrets and webhook.
    await service.connectStripeApiKey(user, org, {
      ...base,
      apiKey: 'sk_live_zyxwvutsrqponmlk9876',
      webhookSecret: 'whsec_from_dashboard_0123456789',
    });
    const replaced = await stripeRow(org);
    expect(replaced).toMatchObject({
      apiKeyHint: 'sk_live_…9876',
      webhookEndpointId: null,
    });
    expect(stripe.deletedWebhooks).toEqual(['we_1', 'we_2']);
    const [{ count }] = await prisma.$queryRaw<Array<{ count: bigint }>>`
      select count(*) from vault.secrets where id = any(${[row.apiKeySecretId!, row.webhookSecretId!]}::uuid[])`;
    expect(Number(count)).toBe(0);

    // Removing it stops payments and deletes the secrets.
    await expect(
      service.removeStripeApiKey(user, org, { reason: 'Moving to Connect' }),
    ).resolves.toEqual({ status: 'disconnected' });
    await expect(stripeRow(org)).resolves.toMatchObject({
      status: 'disconnected',
      apiKeySecretId: null,
      webhookSecretId: null,
    });
    await expect(store.apiKeyForAccount('acct_own_key')).resolves.toBeNull();
    expect(stripe.forgotten).toBeGreaterThanOrEqual(3);
  });

  it('opens a form test with the key the form loads with (TASK-020)', async () => {
    const own = orgs[3]!;
    await expect(service.testPaymentForm(user, own)).rejects.toThrow(
      'No Stripe account is connected',
    );
    stripe.ownAccountId = 'acct_form_test';
    await service.connectStripeApiKey(user, own, {
      reason: 'Use our own Stripe account',
      apiKey: 'rk_test_abcdefghijklmnop1234',
      webhookSecret: 'whsec_from_dashboard_0123456789',
    });
    await expect(service.testPaymentForm(user, own)).rejects.toThrow(
      'Add a publishable key first',
    );
    await service.setStripePublishableKey(user, own, {
      publishableKey: 'pk_test_ownkeyabcdefghijklmnop',
      reason: 'Payment form',
    });
    await expect(service.testPaymentForm(user, own)).resolves.toEqual({
      kind: 'in_page',
      sessionId: 'cs_test_form',
      clientSecret: 'cs_test_form_secret_x',
      publishableKey: 'pk_test_ownkeyabcdefghijklmnop',
      stripeAccount: null,
    });

    expect(stripe.formTests).toEqual(['acct_form_test']);
  });

  it('needs no platform Stripe credentials: Stripe is always available with an own key', async () => {
    const stripeVM = (await service.list(user, orgs[3]!)).providers.find(
      (p) => p.provider === 'stripe',
    );
    expect(stripeVM).toMatchObject({ available: true });
    expect(stripeVM).not.toHaveProperty('connectAvailable');
    expect(stripeVM).not.toHaveProperty('canLinkExistingAccount');
  });
});
