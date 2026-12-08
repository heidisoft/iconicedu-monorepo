/**
 * Pure rules for recording legacy Stripe Payment Link payments (TASK-042).
 * Single entry and the CSV import share them, so both validate and split a
 * payment the same way.
 */
import type {
  LegacyImportRowStatus,
  LegacyPaymentAllocation,
  LegacyPaymentVerification,
} from '@iconicedu/shared-types';

export type LegacyProblemCode =
  | 'invalid'
  | 'unresolved'
  | 'currency_mismatch'
  | 'duplicate'
  | 'conflict';

/** A reason a legacy payment cannot be recorded, mapped to HTTP or a CSV row status. */
export class LegacyPaymentProblem extends Error {
  constructor(
    readonly code: LegacyProblemCode,
    message: string,
  ) {
    super(message);
  }
}

export interface LegacySplit {
  billAppliedMinor: number;
  creditMinor: number;
  historicalMinor: number;
}

/**
 * Splits what is left of a payment after refunds. Only a verified payment
 * (read from Stripe or reviewed by staff with evidence) may pay a bill or
 * become credit; anything else is history. A bill takes what it still owes
 * and the rest stays credit, as with any other payment (REQ-026).
 */
export function planLegacySplit(input: {
  amountMinor: number;
  refundedMinor: number;
  allocation: LegacyPaymentAllocation;
  verification: LegacyPaymentVerification;
  creditMinor?: number;
  billOutstandingMinor?: number;
}): LegacySplit {
  const { amountMinor, refundedMinor } = input;
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0)
    throw new LegacyPaymentProblem('invalid', 'The amount must be more than zero.');
  if (!Number.isSafeInteger(refundedMinor) || refundedMinor < 0)
    throw new LegacyPaymentProblem('invalid', 'The refunded amount cannot be negative.');
  if (refundedMinor > amountMinor)
    throw new LegacyPaymentProblem(
      'invalid',
      'The refunded amount is more than the payment.',
    );
  const net = amountMinor - refundedMinor;
  if (input.allocation === 'history' || net === 0)
    return { billAppliedMinor: 0, creditMinor: 0, historicalMinor: net };
  if (input.verification === 'unverified')
    throw new LegacyPaymentProblem(
      'invalid',
      'Add source evidence before this payment can pay a bill or become credit.',
    );
  if (input.allocation === 'credit') {
    const credit = input.creditMinor ?? net;
    if (!Number.isSafeInteger(credit) || credit < 0 || credit > net)
      throw new LegacyPaymentProblem(
        'invalid',
        'The unused credit must be between zero and what was paid less refunds.',
      );
    return { billAppliedMinor: 0, creditMinor: credit, historicalMinor: net - credit };
  }
  const outstanding = input.billOutstandingMinor ?? 0;
  if (outstanding <= 0)
    throw new LegacyPaymentProblem('invalid', 'That bill has nothing left to pay.');
  const applied = Math.min(net, outstanding);
  return { billAppliedMinor: applied, creditMinor: net - applied, historicalMinor: 0 };
}

/** The CSV preview status for a row that can be recorded. */
export function importStatusOf(
  amountMinor: number,
  refundedMinor: number,
  split: LegacySplit,
): LegacyImportRowStatus {
  if (refundedMinor > 0 && refundedMinor >= amountMinor) return 'refunded';
  if (
    refundedMinor > 0 ||
    (split.historicalMinor > 0 && split.creditMinor + split.billAppliedMinor > 0)
  )
    return 'partial';
  return 'ready';
}

/** Digits after the decimal point for a currency (JPY 0, USD 2). */
export function currencyDigits(currency: string) {
  try {
    return (
      new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
        .maximumFractionDigits ?? 2
    );
  } catch {
    throw new LegacyPaymentProblem('invalid', `Unknown currency ${currency}.`);
  }
}

/** "45.00" in USD → 4500; null when it is not an amount. */
export function majorToMinor(value: string, currency: string): number | null {
  const trimmed = value.trim().replace(/,/g, '');
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return null;
  const digits = currencyDigits(currency);
  const [whole, fraction = ''] = trimmed.split('.');
  if (fraction.length > digits) return null;
  const minor = Number(whole) * 10 ** digits + Number(fraction.padEnd(digits, '0') || 0);
  return Number.isSafeInteger(minor) ? minor : null;
}

/** Parses CSV text (RFC 4180 quoting) into rows of cells. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell === '') quoted = true;
    else if (char === ',') {
      row.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += char;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((value) => value.trim() !== ''));
}

export const LEGACY_CSV_COLUMNS = [
  'family_id',
  'guardian_email',
  'classroom_id',
  'stripe_account',
  'transaction_id',
  'payment_link',
  'amount',
  'currency',
  'refunded',
  'paid_on',
  'allocation',
  'bill_document_id',
  'credit_amount',
  'covered_until',
  'evidence',
] as const;
export type LegacyCsvColumn = (typeof LEGACY_CSV_COLUMNS)[number];

/** Rows keyed by header, with their 1-based line number in the file. */
export function csvRecords(text: string) {
  const [header, ...rows] = parseCsv(text);
  if (!header) throw new LegacyPaymentProblem('invalid', 'The file is empty.');
  const names = header.map((name) => name.trim().toLowerCase());
  for (const required of ['transaction_id', 'allocation'] as const)
    if (!names.includes(required))
      throw new LegacyPaymentProblem('invalid', `The file needs a ${required} column.`);
  return rows.map((cells, index) => {
    const record: Partial<Record<LegacyCsvColumn, string>> = {};
    names.forEach((name, column) => {
      if ((LEGACY_CSV_COLUMNS as readonly string[]).includes(name)) {
        const value = cells[column]?.trim();
        if (value) record[name as LegacyCsvColumn] = value;
      }
    });
    return { line: index + 2, record };
  });
}

export const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
