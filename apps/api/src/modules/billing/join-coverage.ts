import type { JoinCoverageVM } from '@iconicedu/shared-types';
import { addDays } from './billing-documents-plan';

export interface JoinCoverageFacts {
  /** The lesson is read as lesson credit on its date (pay-after is never checked). */
  lessonCredit: boolean;
  lessonDate: string;
  lessonStartAt: string;
  priceMinor: number;
  reservedMinor: number;
  /** Dates and amounts of lessons the family still owes for. */
  owed: Array<{ date: string; amountMinor: number }>;
  allowanceWeeks: number;
  overridden: boolean;
  familyId: string;
  currency: string;
}

/**
 * REQ-021 at join time. A lesson is covered when its credit is reserved. If not,
 * the allowance runs from the family's first uncovered lesson (the oldest one
 * still owed, else this one) for the allowance weeks: inside it the learner
 * joins and the lesson becomes an amount owed; after it, joining needs the
 * owed lessons and this one paid. Paying everything owed resets the allowance,
 * because the oldest owed lesson is then this one. An allowance of 0 weeks
 * means every uncovered lesson needs payment first.
 */
export function planJoinCoverage(facts: JoinCoverageFacts): JoinCoverageVM {
  const base = {
    familyId: facts.familyId,
    currency: facts.currency,
    lessonStartAt: facts.lessonStartAt,
    overridden: false,
  };
  if (!facts.lessonCredit)
    return { ...base, status: 'not_applicable', amountMinor: 0, allowanceEndsOn: null };
  const uncoveredMinor = Math.max(facts.priceMinor - facts.reservedMinor, 0);
  if (uncoveredMinor === 0)
    return { ...base, status: 'covered', amountMinor: 0, allowanceEndsOn: null };
  if (facts.overridden)
    return {
      ...base,
      status: 'covered',
      amountMinor: 0,
      allowanceEndsOn: null,
      overridden: true,
    };
  const owedMinor = facts.owed.reduce((sum, item) => sum + item.amountMinor, 0);
  const firstUncovered = facts.owed.reduce(
    (first, item) => (item.date < first ? item.date : first),
    facts.lessonDate,
  );
  // The last day joining is still allowed; 0 weeks leaves no such day.
  const allowanceEndsOn =
    facts.allowanceWeeks > 0
      ? addDays(firstUncovered, facts.allowanceWeeks * 7 - 1)
      : null;
  const amountMinor = owedMinor + uncoveredMinor;
  if (allowanceEndsOn && facts.lessonDate <= allowanceEndsOn)
    return { ...base, status: 'within_allowance', amountMinor, allowanceEndsOn };
  return { ...base, status: 'payment_needed', amountMinor, allowanceEndsOn };
}
