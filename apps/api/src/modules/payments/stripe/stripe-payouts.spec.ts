import type Stripe from 'stripe';
import {
  StripeSdkConnectGateway,
  toProviderPayoutTransaction,
} from './stripe-connect.gateway';

// Placeholder key: Stripe is replaced below, nothing reaches the network.
const gateway = new StripeSdkConnectGateway({
  secretKey: 'sk_test_spec_only',
  webhookSecret: null,
  clientId: null,
});

const page = <T>(rows: T[]) => ({ autoPagingToArray: jest.fn().mockResolvedValue(rows) });

const transaction = (fields: Partial<Stripe.BalanceTransaction>) =>
  ({
    id: 'txn',
    amount: 0,
    fee: 0,
    net: 0,
    source: null,
    ...fields,
  }) as Stripe.BalanceTransaction;

describe('stripe payouts (TASK-035)', () => {
  it('reads payments by payment intent, refunds by refund id, and skips the payout itself', () => {
    expect(
      toProviderPayoutTransaction(
        transaction({
          id: 'txn_1',
          type: 'charge',
          amount: 10_000,
          fee: 320,
          net: 9_680,
          source: {
            id: 'ch_1',
            object: 'charge',
            payment_intent: 'pi_1',
          } as Stripe.Charge,
        }),
      ),
    ).toEqual({
      id: 'txn_1',
      type: 'payment',
      grossMinor: 10_000,
      feeMinor: 320,
      netMinor: 9_680,
      sourceId: 'pi_1',
    });
    expect(
      toProviderPayoutTransaction(
        transaction({
          id: 'txn_2',
          type: 'refund',
          amount: -500,
          net: -500,
          source: 're_1',
        }),
      ),
    ).toMatchObject({ type: 'refund', sourceId: 're_1', grossMinor: -500 });
    expect(
      toProviderPayoutTransaction(transaction({ type: 'stripe_fee', amount: -200 }))
        ?.type,
    ).toBe('fee');
    expect(toProviderPayoutTransaction(transaction({ type: 'adjustment' }))?.type).toBe(
      'other',
    );
    expect(toProviderPayoutTransaction(transaction({ type: 'payout' }))).toBeNull();
  });

  it('lists a month of payouts on the connected account with their transactions', async () => {
    const payoutsList = jest.fn().mockReturnValue(
      page([
        {
          id: 'po_1',
          status: 'paid',
          arrival_date: 1_764_979_200,
          currency: 'usd',
          amount: 9_480,
        },
      ]),
    );
    const transactionsList = jest.fn().mockReturnValue(
      page([
        transaction({
          id: 'txn_1',
          type: 'payment',
          amount: 10_000,
          fee: 320,
          net: 9_680,
          source: 'py_1',
        }),
        transaction({ id: 'txn_p', type: 'payout', amount: -9_480 }),
      ]),
    );
    Object.assign(gateway as unknown as { stripe: unknown }, {
      stripe: {
        payouts: { list: payoutsList },
        balanceTransactions: { list: transactionsList },
      },
    });

    const result = await gateway.listPayouts({
      accountId: 'acct_org',
      from: new Date('2025-12-01T00:00:00Z'),
      to: new Date('2026-01-01T00:00:00Z'),
    });

    expect(payoutsList).toHaveBeenCalledWith(
      { arrival_date: { gte: 1_764_547_200, lt: 1_767_225_600 }, limit: 100 },
      { stripeAccount: 'acct_org' },
    );
    expect(transactionsList).toHaveBeenCalledWith(
      { payout: 'po_1', limit: 100, expand: ['data.source'] },
      { stripeAccount: 'acct_org' },
    );
    expect(result).toEqual([
      {
        id: 'po_1',
        status: 'paid',
        arrivalDate: '2025-12-06',
        currency: 'USD',
        amountMinor: 9_480,
        transactions: [
          {
            id: 'txn_1',
            type: 'payment',
            grossMinor: 10_000,
            feeMinor: 320,
            netMinor: 9_680,
            sourceId: 'py_1',
          },
        ],
      },
    ]);
  });
});
