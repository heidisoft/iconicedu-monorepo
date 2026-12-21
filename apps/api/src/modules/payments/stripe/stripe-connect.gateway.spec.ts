import Stripe from 'stripe';
import { StripeSdkConnectGateway } from './stripe-connect.gateway';

// Placeholder values: nothing here reaches Stripe.
const secret = 'whsec_org_own_spec';
const gateway = new StripeSdkConnectGateway();

function signed(payload: object, signingSecret = secret) {
  const body = JSON.stringify(payload);
  const header = new Stripe('sk_test_spec_only').webhooks.generateTestHeaderString({
    payload: body,
    secret: signingSecret,
  });
  return { body: Buffer.from(body), header };
}

function read(event: { body: Buffer; header: string }, accountId = 'acct_own') {
  return gateway.verifyAccountEvent(event.body, event.header, {
    webhookSecret: secret,
    accountId,
  });
}

describe('stripe gateway with an organization’s own key (ADR-011, ADR-030)', () => {
  it('reads a refund status change, attributed to the organization’s account', () => {
    const refund = (status: string, type = 'refund.updated') =>
      signed({
        id: `evt_${status}`,
        object: 'event',
        type,
        data: {
          object: { id: 're_1', object: 'refund', status, failure_reason: null },
        },
      });
    const update = read(refund('succeeded'));
    expect(update.accountId).toBe('acct_own');
    expect(update.refundUpdate).toEqual({
      refundId: 're_1',
      status: 'succeeded',
      failureReason: null,
    });
    expect(read(refund('canceled', 'refund.failed')).refundUpdate?.status).toBe('failed');
    expect(read(refund('pending', 'charge.refund.updated')).refundUpdate?.status).toBe(
      'pending',
    );
    expect(read(refund('succeeded', 'charge.succeeded')).refundUpdate).toBeUndefined();
  });

  it('reads an account update as the organization’s account', () => {
    const event = read(
      signed({
        id: 'evt_2',
        object: 'event',
        type: 'account.updated',
        data: { object: { id: 'acct_own', object: 'account' } },
      }),
    );
    expect(event).toEqual({
      id: 'evt_2',
      type: 'account.updated',
      accountId: 'acct_own',
    });
  });

  it('rejects a forged body or another organization’s signature', () => {
    const { header } = signed({
      id: 'evt_3',
      object: 'event',
      type: 'account.updated',
      data: { object: {} },
    });
    expect(() => read({ body: Buffer.from('{"id":"evt_forged"}'), header })).toThrow();
    const elsewhere = signed(
      { id: 'evt_4', object: 'event', type: 'account.updated', data: { object: {} } },
      'whsec_someone_else',
    );
    expect(() => read(elsewhere)).toThrow();
  });

  it('needs no platform credentials, and refuses an account without a key', async () => {
    const lookups: string[] = [];
    const own = new StripeSdkConnectGateway({
      apiKeyForAccount: (accountId) => {
        lookups.push(accountId);
        return Promise.resolve(null);
      },
    });
    await expect(
      own.detachPaymentMethod({ accountId: 'acct_retired', paymentMethodId: 'pm_1' }),
    ).rejects.toThrow('No Stripe API key for account acct_retired');
    await expect(
      own.detachPaymentMethod({ accountId: 'acct_retired', paymentMethodId: 'pm_1' }),
    ).rejects.toThrow();
    // The key lookup is cached between calls.
    expect(lookups).toEqual(['acct_retired']);
  });
});
