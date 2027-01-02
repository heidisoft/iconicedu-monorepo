import type { ProviderPayout } from '@iconicedu/api/modules/payments/stripe/stripe-connect.gateway';
import {
  ageBucket,
  monthRange,
  nextBillingDates,
  refundExceptions,
  stripePaymentUrl,
  summarizePayout,
  toCsv,
} from './billing-staff-area';

describe('staff billing area rules', () => {
  it('finds the next lessons bill and top-up runs', () => {
    const settings = { noticeWindowDays: 5, completionCutoffDays: 3 };
    expect(nextBillingDates('2026-12-02', settings)).toEqual({
      nextStatementDate: '2026-12-04',
      nextTopUpDate: '2026-12-27',
    });
    expect(nextBillingDates('2026-12-28', settings)).toEqual({
      nextStatementDate: '2027-01-04',
      nextTopUpDate: '2027-01-27',
    });
    expect(monthRange('2026-12')).toEqual({ from: '2026-12-01', to: '2027-01-01' });
  });

  it('writes CSV that spreadsheets read safely', () => {
    expect(
      toCsv(
        ['A', 'B'],
        [
          ['x, y', 'say "hi"'],
          ['=SUM(A1)', null],
          [1.5, '-3'],
        ],
      ),
    ).toBe('A,B\r\n"x, y","say ""hi"""\r\n\'=SUM(A1),\r\n1.5,\'-3\r\n');
  });

  it('ages unpaid items by days past due', () => {
    expect(ageBucket('2026-12-07', '2026-12-07')).toBe('not yet due');
    expect(ageBucket('2026-11-30', '2026-12-07')).toBe('1-30 days');
    expect(ageBucket('2026-08-01', '2026-12-07')).toBe('over 90 days');
  });

  it('raises each refund problem staff must act on', () => {
    const now = new Date('2026-12-07T12:00:00Z');
    expect(
      refundExceptions({ id: 'r1', status: 'requested', sendBy: null }, [], now).map(
        (e) => [e.kind, e.nextActions],
      ),
    ).toEqual([['refund_requested', ['approve_refund', 'reject_refund']]]);
    const approved = refundExceptions(
      { id: 'r2', status: 'approved', sendBy: new Date('2026-12-05T00:00:00Z') },
      [
        {
          id: 'p1',
          requestId: 'r2',
          status: 'manual_payout_required',
          failureReason: null,
        },
        { id: 'p2', requestId: 'r2', status: 'pending', failureReason: 'card expired' },
        { id: 'p3', requestId: 'r2', status: 'succeeded', failureReason: null },
        {
          id: 'p4',
          requestId: 'other',
          status: 'manual_payout_required',
          failureReason: null,
        },
      ],
      now,
    );
    expect(approved.map((e) => [e.kind, e.sourceId])).toEqual([
      ['refund_manual_payout', 'p1'],
      ['refund_failed', 'p2'],
      ['refund_past_target', 'r2'],
    ]);
    expect(
      refundExceptions(
        { id: 'r3', status: 'approved', sendBy: new Date('2026-12-10T00:00:00Z') },
        [],
        now,
      ),
    ).toEqual([]);
    expect(
      refundExceptions({ id: 'r4', status: 'completed', sendBy: null }, [], now),
    ).toEqual([]);
  });

  it('matches a payout to billing and totals payments, refunds and fees', () => {
    const payout: ProviderPayout = {
      id: 'po_1',
      status: 'paid',
      arrivalDate: '2026-12-03',
      currency: 'USD',
      amountMinor: 14_100,
      transactions: [
        {
          id: 'txn_1',
          type: 'payment',
          grossMinor: 10_000,
          feeMinor: 320,
          netMinor: 9_680,
          sourceId: 'pi_known',
        },
        {
          id: 'txn_2',
          type: 'payment',
          grossMinor: 5_000,
          feeMinor: 175,
          netMinor: 4_825,
          sourceId: 'pi_wrong',
        },
        {
          id: 'txn_3',
          type: 'payment',
          grossMinor: 1_000,
          feeMinor: 59,
          netMinor: 941,
          sourceId: 'pi_unknown',
        },
        {
          id: 'txn_4',
          type: 'refund',
          grossMinor: -1_000,
          feeMinor: 0,
          netMinor: -1_000,
          sourceId: 're_1',
        },
        {
          id: 'txn_5',
          type: 'fee',
          grossMinor: -200,
          feeMinor: 0,
          netMinor: -200,
          sourceId: null,
        },
      ],
    };
    const vm = summarizePayout(
      payout,
      {
        payments: new Map([
          ['pi_known', { amountMinor: 10_000, familyName: 'Rivera' }],
          ['pi_wrong', { amountMinor: 4_000, familyName: 'Chen' }],
        ]),
        refunds: new Map([['re_1', { amountMinor: 1_000, familyName: 'Rivera' }]]),
      },
      'acct_1',
    );
    expect(vm.transactions.map((t) => t.match)).toEqual([
      'matched',
      'amount_differs',
      'not_in_billing',
      'matched',
      'not_applicable',
    ]);
    expect(vm).toMatchObject({
      paymentsMinor: 16_000,
      refundsMinor: -1_000,
      feesMinor: 754,
      matchedCount: 2,
      unmatchedCount: 2,
      stripeUrl: 'https://dashboard.stripe.com/acct_1/payouts/po_1',
    });
    expect(vm.transactions[0]!.familyName).toBe('Rivera');
  });

  it('links Stripe payments only when both ids are known', () => {
    expect(stripePaymentUrl('acct_1', 'pi_1')).toBe(
      'https://dashboard.stripe.com/acct_1/payments/pi_1',
    );
    expect(stripePaymentUrl(null, 'pi_1')).toBeNull();
  });
});
