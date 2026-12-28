import { gradeIndex } from './grade-ranges';
import type { FamilyPricingMethod, FamilyPricingRuleVersionsVM } from './family-pricing';
import type {
  TutorHourlyPriceVM,
  TutorPaySource,
  TutorRateVersionVM,
} from './tutor-pricing';

/**
 * ADR-043 §1: one table for what a tutor is paid and what families pay, by subject and
 * grade. Every amount is per hour. Stored as one price per grade; screens join
 * neighbouring grades with the same prices into a range.
 */
export interface PriceTableRowVM {
  /** Null for the row that covers every grade. */
  gradeId: string | null;
  /** The rate saved for exactly this row, in the table's `payCurrency`. */
  tutorPay: { current: TutorRateVersionVM | null; upcoming: TutorRateVersionVM | null };
  /** What applies now, from this row or a level behind it. */
  tutorHourly: { amountMinor: number; source: TutorPaySource } | null;
  /** The two below are left out for readers who may not see family prices. */
  /** The rule saved for exactly this row, in the table's `familyCurrency`. */
  familyPricing?: FamilyPricingRuleVersionsVM;
  /** What an hour costs a family booking now, in `familyCurrency`. */
  hourlyPrice?: TutorHourlyPriceVM | null;
}

export interface PriceTableSubjectVM {
  subjectId: string;
  subject: string;
  /** The academy's range for tutor pay, per hour; null when there is none. */
  range: { minimumMinor: number; maximumMinor: number } | null;
  /** The row for every grade first, then the grades with their own prices, in order. */
  rows: PriceTableRowVM[];
}

export interface PriceTableVM {
  asOf: string;
  payCurrency: string;
  academyCurrency: string;
  familyCurrency: string;
  /** Currencies families can pay in, the academy's first. */
  familyCurrencies: string[];
  showsFamilyPrices: boolean;
  /** The grades the tutor teaches; empty on a subject's defaults and when none are set. */
  gradeIds: string[];
  subjects: PriceTableSubjectVM[];
}

export interface SavePriceTableRowPayload {
  subjectId: string;
  /** Null for every grade. */
  gradeIds: string[] | null;
  /** Per hour, in the table's pay currency; 0 goes back to the level behind it. Leave out to keep. */
  tutorPayMinor?: number;
  /** In the table's family currency; `none` goes back to the level behind it. Leave out to keep. */
  familyPricing?: { method: FamilyPricingMethod | 'none'; amount: number };
}

export interface SavePriceTablePayload {
  payCurrency: string;
  familyCurrency: string;
  rows: SavePriceTableRowPayload[];
  /** Existing classes that get the new amounts too (ADR-043 §7). New bookings always do. */
  classroomIds?: string[];
  /** YYYY-MM-DD */
  effectiveFrom: string;
  reason: string;
}

export interface SavePriceTableResultVM {
  saved: number;
  /** Classes changed, with the date each starts: later when its family gets notice first. */
  classes: Array<{ classroomId: string; effectiveFrom: string }>;
}

/** One of a tutor's classes, for choosing which also get a new rate (ADR-043 §7). */
export interface PriceTableClassVM {
  classroomId: string;
  classroom: string | null;
  subjectId: string;
  /** The grade each student's price is for. */
  gradeIds: Array<string | null>;
  /** What the tutor earns there for an hour now, in their pay currency. */
  tutorHourlyMinor: number | null;
  /** The rest is left out for readers who may not see family prices. */
  /** What the class's families pay for an hour now, one entry per currency. */
  families?: Array<{ currency: string; hourlyMinor: number; count: number }>;
  /**
   * What the academy keeps for an hour now, in the families' currency, with the rate from
   * it to the tutor's pay currency. Null when it can't be added up.
   */
  margin?: { currency: string; amountMinor: number; exchangeRate: string | null } | null;
}

/** A row of the table as people read and edit it. */
export interface PriceTableRange {
  /** Null for every grade. */
  gradeIds: string[] | null;
  /** The stored rows it stands for; the first one's amounts are everyone's. */
  rows: PriceTableRowVM[];
}

const sameVersion = (
  a: { amountMinor: number; effectiveFrom: string } | null,
  b: { amountMinor: number; effectiveFrom: string } | null,
) => a?.amountMinor === b?.amountMinor && a?.effectiveFrom === b?.effectiveFrom;

const ruleKey = (
  rule: { method: string; amount: number; effectiveFrom: string } | null | undefined,
) => (rule ? `${rule.method}|${rule.amount}|${rule.effectiveFrom}` : '');

function samePrices(a: PriceTableRowVM, b: PriceTableRowVM) {
  return (
    a.tutorPay.current?.amountMinor === b.tutorPay.current?.amountMinor &&
    sameVersion(a.tutorPay.upcoming, b.tutorPay.upcoming) &&
    a.familyPricing?.current?.method === b.familyPricing?.current?.method &&
    a.familyPricing?.current?.amount === b.familyPricing?.current?.amount &&
    ruleKey(a.familyPricing?.upcoming) === ruleKey(b.familyPricing?.upcoming) &&
    a.tutorHourly?.amountMinor === b.tutorHourly?.amountMinor &&
    a.hourlyPrice?.familyMinor === b.hourlyPrice?.familyMinor
  );
}

/** Joins neighbouring grades with the same prices into ranges, every grade first. */
export function priceTableRanges(rows: readonly PriceTableRowVM[]): PriceTableRange[] {
  const ranges: PriceTableRange[] = [];
  const graded = rows
    .filter((row) => row.gradeId !== null)
    .sort((a, b) => gradeIndex(a.gradeId!) - gradeIndex(b.gradeId!));
  for (const row of rows)
    if (row.gradeId === null) ranges.push({ gradeIds: null, rows: [row] });
  for (const row of graded) {
    const last = ranges[ranges.length - 1];
    const previous = last?.gradeIds ? last.rows[last.rows.length - 1] : undefined;
    if (
      last?.gradeIds &&
      previous &&
      gradeIndex(previous.gradeId!) + 1 === gradeIndex(row.gradeId!) &&
      samePrices(previous, row)
    ) {
      last.gradeIds.push(row.gradeId!);
      last.rows.push(row);
    } else ranges.push({ gradeIds: [row.gradeId!], rows: [row] });
  }
  return ranges;
}
