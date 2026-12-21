import Stripe from 'stripe';
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { StripeWebhookController } from '../payment-providers.controller';
import type { PaymentProvidersService } from '../payment-providers.service';
import { StripePaymentProvider } from './stripe-payment-provider';
import {
  StripeSdkConnectGateway,
  stripeConnectConfigFromEnv,
} from './stripe-connect.gateway';

// Placeholder values: nothing here reaches Stripe.
const secret = 'whsec_spec_only';
const gateway = new StripeSdkConnectGateway({
  secretKey: 'sk_test_spec_only',
  webhookSecret: secret,
  clientId: null,
});

function signed(payload: object) {
  const body = JSON.stringify(payload);
  const header = new Stripe('sk_test_spec_only').webhooks.generateTestHeaderString({
    payload: body,
    secret,
  });
  return { body: Buffer.from(body), header };
}

describe('stripe connect gateway', () => {
  it('reads a refund status change on a connected account', () => {
    const refund = (status: string, type = 'refund.updated') =>
      signed({
        id: `evt_${status}`,
        object: 'event',
        type,
        account: 'acct_org',
        data: {
          object: { id: 're_1', object: 'refund', status, failure_reason: null },
        },
      });
    const read = (event: { body: Buffer; header: string }) =>
      gateway.verifyEvent(event.body, event.header).refundUpdate;
    expect(read(refund('succeeded'))).toEqual({
      refundId: 're_1',
      status: 'succeeded',
      failureReason: null,
    });
    expect(read(refund('canceled', 'refund.failed'))?.status).toBe('failed');
    expect(read(refund('pending', 'charge.refund.updated'))?.status).toBe('pending');
    expect(read(refund('succeeded', 'charge.succeeded'))).toBeUndefined();
  });

  it('reads the connected account from a Connect event', () => {
    const { body, header } = signed({
      id: 'evt_1',
      object: 'event',
      type: 'account.application.deauthorized',
      account: 'acct_9',
      data: { object: { id: 'ca_app' } },
    });
    expect(gateway.verifyEvent(body, header)).toEqual({
      id: 'evt_1',
      type: 'account.application.deauthorized',
      accountId: 'acct_9',
    });
  });

  it('falls back to the account object for account events', () => {
    const { body, header } = signed({
      id: 'evt_2',
      object: 'event',
      type: 'account.updated',
      data: { object: { id: 'acct_7', object: 'account' } },
    });
    expect(gateway.verifyEvent(body, header).accountId).toBe('acct_7');
  });

  it('rejects a body that does not match its signature', () => {
    const { header } = signed({
      id: 'evt_3',
      object: 'event',
      type: 'account.updated',
      data: { object: {} },
    });
    expect(() =>
      gateway.verifyEvent(Buffer.from('{"id":"evt_forged"}'), header),
    ).toThrow();
  });

  it('is off without a secret key, and OAuth only with a client id', () => {
    expect(stripeConnectConfigFromEnv({})).toBeNull();
    const config = stripeConnectConfigFromEnv({ STRIPE_SECRET_KEY: ' sk_test_x ' });
    expect(config).toEqual({
      secretKey: 'sk_test_x',
      webhookSecret: null,
      clientId: null,
      publishableKey: null,
    });
    expect(new StripeSdkConnectGateway(config!).oauthAvailable).toBe(false);
  });
});

describe('stripe webhook controller', () => {
  const handle = jest.fn().mockResolvedValue({ duplicate: false });
  const providers = { handleStripeEvent: handle } as unknown as PaymentProvidersService;

  it('passes verified events to the service', async () => {
    const controller = new StripeWebhookController(
      providers,
      new StripePaymentProvider(gateway),
    );
    const { body, header } = signed({
      id: 'evt_4',
      object: 'event',
      type: 'account.updated',
      data: { object: { id: 'acct_1', object: 'account' } },
    });
    await expect(controller.connect({ rawBody: body }, header)).resolves.toEqual({
      received: true,
    });
    expect(handle).toHaveBeenCalledWith({
      id: 'evt_4',
      type: 'account.updated',
      accountId: 'acct_1',
    });
  });

  it('refuses unsigned or forged requests', async () => {
    const controller = new StripeWebhookController(
      providers,
      new StripePaymentProvider(gateway),
    );
    await expect(
      controller.connect({ rawBody: Buffer.from('{}') }, undefined),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      controller.connect({ rawBody: Buffer.from('{}') }, 't=1,v1=bad'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('asks Stripe to retry while Stripe is not configured', async () => {
    const controller = new StripeWebhookController(
      providers,
      new StripePaymentProvider(null),
    );
    await expect(
      controller.connect({ rawBody: Buffer.from('{}') }, 'sig'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});

describe('stripe gateway with an organization’s own key (ADR-011)', () => {
  it('attributes an own-account webhook to that account, so payments and refunds are read', () => {
    const own = new StripeSdkConnectGateway(null);
    const ownSecret = 'whsec_org_own_spec';
    const body = JSON.stringify({
      id: 'evt_own',
      object: 'event',
      type: 'refund.updated',
      data: { object: { id: 're_own', object: 'refund', status: 'succeeded' } },
    });
    const header = new Stripe('sk_test_spec_only').webhooks.generateTestHeaderString({
      payload: body,
      secret: ownSecret,
    });
    const event = own.verifyAccountEvent(Buffer.from(body), header, {
      webhookSecret: ownSecret,
      accountId: 'acct_own',
    });
    expect(event.accountId).toBe('acct_own');
    expect(event.refundUpdate).toEqual({
      refundId: 're_own',
      status: 'succeeded',
      failureReason: null,
    });
    expect(() =>
      own.verifyAccountEvent(Buffer.from(body), header, {
        webhookSecret: 'whsec_someone_else',
        accountId: 'acct_own',
      }),
    ).toThrow();
  });

  it('works without platform keys for own-key accounts, and refuses Connect-only calls', async () => {
    const lookups: string[] = [];
    const own = new StripeSdkConnectGateway(null, {
      apiKeyForAccount: (accountId) => {
        lookups.push(accountId);
        return Promise.resolve(null);
      },
    });
    expect(own.platformAvailable).toBe(false);
    await expect(own.createAccount({ orgId: 'org' }, 'key')).rejects.toThrow(
      'Stripe Connect is not configured',
    );
    // A Connect account with no platform key cannot be reached.
    await expect(
      own.detachPaymentMethod({ accountId: 'acct_connect', paymentMethodId: 'pm_1' }),
    ).rejects.toThrow('Stripe Connect is not configured');
    await expect(
      own.detachPaymentMethod({ accountId: 'acct_connect', paymentMethodId: 'pm_1' }),
    ).rejects.toThrow();
    // The key lookup is cached between calls.
    expect(lookups).toEqual(['acct_connect']);
  });
});
