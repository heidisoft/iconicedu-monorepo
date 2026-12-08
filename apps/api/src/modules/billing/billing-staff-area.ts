import type {
  BillingExceptionAction,
  BillingExceptionKind,
  PayoutTransactionMatch,
  PayoutTransactionVM,
  PayoutVM,
} from '@iconicedu/shared-types';
import type { ProviderPayout } from '@iconicedu/api/modules/payments/stripe/stripe-connect.gateway';
import { addDays, monthStart } from './billing-documents-plan';

/**
 * Pure rules for the staff billing area (TASK-019, TASK-024, TASK-035), kept
 * apart from the queries so they are tested without a database.
 */

/** The next monthly runs: the lessons bill after the completion cutoff, and the top-up before the 1st. */
export function nextBillingDates(
  today: string,
  settings: { noticeWindowDays: number; completionCutoffDays: number },
) {
  const thisMonth = monthStart(today);
  const nextMonth = monthStart(today, 1);
  const billThisMonth = addDays(thisMonth, settings.completionCutoffDays);
  const topUpThisMonth = addDays(nextMonth, -settings.noticeWindowDays);
  return {
    nextStatementDate:
      today < billThisMonth
        ? billThisMonth
        : addDays(nextMonth, settings.completionCutoffDays),
    nextTopUpDate:
      today < topUpThisMonth
        ? topUpThisMonth
        : addDays(monthStart(today, 2), -settings.noticeWindowDays),
  };
}

/** YYYY-MM to [first day, first day of next month). */
export function monthRange(month: string) {
  const from = `${month}-01`;
  return { from, to: monthStart(from, 1) };
}

export function isMonth(value: string | undefined): value is string {
  return Boolean(value && /^\d{4}-(0[1-9]|1[0-2])$/.test(value));
}

export function isDate(value: string | undefined): value is string {
  return Boolean(
    value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)),
  );
}

/** RFC 4180 CSV; cells that start like a formula are prefixed so spreadsheets don't run them. */
export function toCsv(columns: string[], rows: Array<Array<string | number | null>>) {
  const cell = (value: string | number | null) => {
    if (value === null || value === undefined) return '';
    let text = String(value);
    if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return [columns, ...rows].map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
}

/** Ageing buckets for unpaid documents, by days past due. */
export function ageBucket(dueDate: string, today: string) {
  const days = Math.floor((Date.parse(today) - Date.parse(dueDate)) / 86_400_000);
  if (days <= 0) return 'not yet due';
  if (days <= 30) return '1-30 days';
  if (days <= 60) return '31-60 days';
  if (days <= 90) return '61-90 days';
  return 'over 90 days';
}

export interface RefundRow {
  id: string;
  status: string;
  sendBy: Date | null;
}

export interface RefundPortionRow {
  id: string;
  requestId: string;
  status: string;
  failureReason: string | null;
}

/**
 * TASK-024 refund exceptions: awaiting approval, past the send-by target,
 * failed at Stripe, or waiting for a manual payout. A request can raise more
 * than one (a failed portion on an overdue refund).
 */
export function refundExceptions(
  request: RefundRow,
  portions: RefundPortionRow[],
  now: Date,
): Array<{
  kind: Extract<
    BillingExceptionKind,
    'refund_requested' | 'refund_past_target' | 'refund_failed' | 'refund_manual_payout'
  >;
  sourceId: string;
  nextActions: BillingExceptionAction[];
  familyStatus: string;
  detail: string | null;
}> {
  if (request.status === 'requested')
    return [
      {
        kind: 'refund_requested',
        sourceId: request.id,
        nextActions: ['approve_refund', 'reject_refund'],
        familyStatus: 'Refund requested, waiting for approval',
        detail: null,
      },
    ];
  if (request.status !== 'approved') return [];
  const found: ReturnType<typeof refundExceptions> = [];
  for (const portion of portions.filter((row) => row.requestId === request.id)) {
    if (portion.status === 'manual_payout_required')
      found.push({
        kind: 'refund_manual_payout',
        sourceId: portion.id,
        nextActions: ['record_manual_payout'],
        familyStatus: 'Refund approved, being sent',
        detail: portion.failureReason,
      });
    else if (portion.status === 'pending' && portion.failureReason)
      found.push({
        kind: 'refund_failed',
        sourceId: portion.id,
        nextActions: ['record_manual_payout'],
        familyStatus: 'Refund approved, being sent',
        detail: portion.failureReason,
      });
  }
  if (request.sendBy && request.sendBy.getTime() < now.getTime())
    found.push({
      kind: 'refund_past_target',
      sourceId: request.id,
      nextActions: ['open_family'],
      familyStatus: 'Refund approved, being sent',
      detail: `Target was ${request.sendBy.toISOString().slice(0, 10)}`,
    });
  return found;
}

export interface LedgerPaymentRef {
  amountMinor: number;
  familyName: string | null;
}

/**
 * Matches each payment and refund in a Stripe payout to billing's record of
 * it (by payment intent or refund id), and totals the payout (TASK-035).
 */
export function summarizePayout(
  payout: ProviderPayout,
  ledger: {
    payments: Map<string, LedgerPaymentRef>;
    refunds: Map<string, LedgerPaymentRef>;
  },
  accountId: string,
): PayoutVM {
  let paymentsMinor = 0;
  let refundsMinor = 0;
  let feesMinor = 0;
  let otherMinor = 0;
  let matchedCount = 0;
  let unmatchedCount = 0;
  const transactions: PayoutTransactionVM[] = payout.transactions.map((transaction) => {
    feesMinor += transaction.feeMinor;
    let match: PayoutTransactionMatch = 'not_applicable';
    let familyName: string | null = null;
    if (transaction.type === 'payment' || transaction.type === 'refund') {
      if (transaction.type === 'payment') paymentsMinor += transaction.grossMinor;
      else refundsMinor += transaction.grossMinor;
      const book = transaction.type === 'payment' ? ledger.payments : ledger.refunds;
      const known = transaction.sourceId ? book.get(transaction.sourceId) : undefined;
      if (!known) match = 'not_in_billing';
      else {
        familyName = known.familyName;
        match =
          known.amountMinor === Math.abs(transaction.grossMinor)
            ? 'matched'
            : 'amount_differs';
      }
      if (match === 'matched') matchedCount += 1;
      else unmatchedCount += 1;
    } else if (transaction.type === 'fee') {
      feesMinor += -transaction.grossMinor;
    } else {
      otherMinor += transaction.grossMinor;
    }
    return { ...transaction, match, familyName };
  });
  return {
    id: payout.id,
    status: payout.status,
    arrivalDate: payout.arrivalDate,
    currency: payout.currency,
    amountMinor: payout.amountMinor,
    paymentsMinor,
    refundsMinor,
    feesMinor,
    otherMinor,
    matchedCount,
    unmatchedCount,
    transactions,
    stripeUrl: `https://dashboard.stripe.com/${accountId}/payouts/${payout.id}`,
  };
}

export function stripePaymentUrl(
  accountId: string | null,
  paymentIntentId: string | null,
) {
  if (!accountId || !paymentIntentId) return null;
  return `https://dashboard.stripe.com/${accountId}/payments/${paymentIntentId}`;
}

/** Minor units to the currency's major units, for reports (2 decimals for USD, 0 for JPY). */
export function toMajor(minor: number, currency: string) {
  let digits = 2;
  try {
    digits =
      new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
        .maximumFractionDigits ?? 2;
  } catch {
    // An unknown code keeps two decimals.
  }
  return minor / 10 ** digits;
}
