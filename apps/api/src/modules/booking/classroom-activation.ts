import { BadRequestException } from '@nestjs/common';
import { ACTIVATION_ISSUE_LABELS, earliestBillingStart } from '@iconicedu/shared-types';
import { monthStart } from '@iconicedu/api/modules/billing/billing-documents-plan';
import { getLocalDate } from '@iconicedu/utils';

/**
 * Why an existing classroom cannot start monthly billing yet (TASK-041). Staff
 * resolve every issue before activation; none is guessed by code.
 */
export type ClassroomActivationIssue =
  /** More than one tutor: a lesson's pay goes to one. */
  | 'several_tutors'
  | 'no_learner'
  /** ADR-043: the student's grade decides their price. */
  | 'no_grade'
  | 'no_tutor'
  /** No family with a billing-permitted guardian for the learner. */
  | 'no_billing_family'
  /** The learner is in several such families; staff pick the payer (DEP-006). */
  | 'multiple_billing_families'
  | 'no_schedule'
  /** The classroom's subject text matches no subject in the organization's catalog. */
  | 'subject_not_in_catalog'
  /** No billing settings or class offering is published for the subject. */
  | 'not_offered'
  /** No subject rate and margin are in effect for the proposed start date. */
  | 'no_rate';

export interface ClassroomActivationFacts {
  /** The student being started; a group class is checked once for each (ADR-042 §4). */
  learnerProfileId: string | null;
  gradeId: string | null;
  tutorProfileIds: string[];
  billingFamilyIds: string[];
  scheduleCount: number;
  subjectId: string | null;
  offered: boolean;
  priced: boolean;
}

/** Every issue that blocks starting one student's billing in a classroom, in the order staff fix them. */
export function classroomActivationIssues(
  facts: ClassroomActivationFacts,
): ClassroomActivationIssue[] {
  const issues: ClassroomActivationIssue[] = [];
  if (facts.tutorProfileIds.length > 1) issues.push('several_tutors');
  if (!facts.learnerProfileId) issues.push('no_learner');
  else if (!facts.gradeId) issues.push('no_grade');
  if (!facts.tutorProfileIds.length) issues.push('no_tutor');
  if (facts.learnerProfileId) {
    if (!facts.billingFamilyIds.length) issues.push('no_billing_family');
    else if (facts.billingFamilyIds.length > 1) issues.push('multiple_billing_families');
  }
  if (!facts.scheduleCount) issues.push('no_schedule');
  if (!facts.subjectId) issues.push('subject_not_in_catalog');
  else if (!facts.offered) issues.push('not_offered');
  else if (!facts.priced) issues.push('no_rate');
  return issues;
}

/**
 * The proposed billing start: the next 1st of the month in the billing
 * timezone, matching how payment option switches take effect (ALT-010). Staff
 * may choose another date at activation.
 */
export function proposedBillingStartDate(now: Date, billingTimezone: string) {
  const today =
    getLocalDate(now.toISOString(), billingTimezone) ?? now.toISOString().slice(0, 10);
  const [year, month] = today.split('-').map(Number) as [number, number];
  const next = new Date(Date.UTC(year, month, 1));
  return next.toISOString().slice(0, 10);
}

/**
 * The first day billed and, when that is before today, the day the class's own plan
 * begins (ADR-045 §1). Null when nothing before today is billed.
 */
export function activationDates(
  input: { billingStartDate?: string; regularBillingFrom?: string },
  today: string,
  proposed: string,
) {
  const valid = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date);
  const billingStartDate = input.billingStartDate ?? proposed;
  const earliest = earliestBillingStart(today);
  if (!valid(billingStartDate) || billingStartDate < earliest)
    throw new BadRequestException(
      `The billing start date can be ${earliest} at the earliest.`,
    );
  if (billingStartDate >= today) return { billingStartDate, regularBillingFrom: null };
  const regularBillingFrom = input.regularBillingFrom ?? proposed;
  if (
    !valid(regularBillingFrom) ||
    regularBillingFrom < today ||
    regularBillingFrom > monthStart(today, 3)
  )
    throw new BadRequestException(
      'Regular billing must start today or later, within the next three months.',
    );
  return { billingStartDate, regularBillingFrom };
}

const WEEKDAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const;

/** The weekday of a local calendar date (YYYY-MM-DD). */
export function weekdayOfLocalDate(date: string): (typeof WEEKDAYS)[number] {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return WEEKDAYS[(day + 6) % 7]!;
}

/** Issues staff can resolve by choosing at activation rather than fixing data first. */
const RESOLVED_BY_CHOICE: readonly ClassroomActivationIssue[] = [
  'multiple_billing_families',
];

/**
 * Whether a classroom can be activated with the staff's choices (TASK-041).
 * Every dry-run issue blocks except several billing families, which staff
 * resolve by naming the payer.
 */
export function activationBlockers(
  issues: readonly ClassroomActivationIssue[],
  choice: { billingFamilyId: string; billingFamilyIds: readonly string[] },
) {
  const blockers = issues.filter((issue) => !RESOLVED_BY_CHOICE.includes(issue));
  if (!choice.billingFamilyIds.includes(choice.billingFamilyId))
    blockers.push('no_billing_family');
  return blockers;
}

/**
 * Why activation was refused, in words. The reasons are in the message because
 * the global exception filter sends clients nothing else from an exception.
 */
export function activationBlockedMessage(blockers: readonly ClassroomActivationIssue[]) {
  const reasons = [...new Set(blockers)].map((issue) => ACTIVATION_ISSUE_LABELS[issue]);
  return `This classroom can’t be activated yet: ${reasons.join('; ')}.`;
}

/**
 * When the first monthly document for an activated classroom would be sent
 * and fall due (TASK-041 shadow check). Lesson credit is topped up before
 * the month; pay-after lessons are billed after it closes.
 */
export function projectedFirstDocument(
  month: string,
  paymentOption: 'lesson_credit' | 'pay_after',
  settings: {
    noticeWindowDays: number;
    completionCutoffDays: number;
    dueWindowDays: number;
  },
) {
  const addDays = (date: string, days: number) =>
    new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000)
      .toISOString()
      .slice(0, 10);
  const [year, monthIndex] = month.split('-').map(Number) as [number, number];
  const nextMonth = new Date(Date.UTC(year, monthIndex, 1)).toISOString().slice(0, 10);
  if (paymentOption === 'lesson_credit')
    return {
      kind: 'credit_top_up' as const,
      issueDate: addDays(month, -settings.noticeWindowDays),
      dueDate: month,
    };
  const issueDate = addDays(nextMonth, settings.completionCutoffDays);
  return {
    kind: 'lessons_bill' as const,
    issueDate,
    dueDate: addDays(issueDate, settings.dueWindowDays),
  };
}
