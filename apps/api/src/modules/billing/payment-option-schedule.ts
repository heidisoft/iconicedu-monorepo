import type { PrismaClient } from '@prisma/client';
import type { TutoringPaymentOption } from '@iconicedu/shared-types';
import { monthStart } from './billing-documents-plan';

export interface PaymentOptionChange {
  toOption: TutoringPaymentOption;
  /** A billing-timezone calendar date, YYYY-MM-DD. */
  effectiveFrom: string;
}

/**
 * The payment option for a lesson on a billing date (TASK-010): the latest
 * switch on or before that date, else the option the classroom was booked with.
 */
export function paymentOptionOn(
  booked: TutoringPaymentOption,
  changes: readonly PaymentOptionChange[],
  billingDate: string,
): TutoringPaymentOption {
  let option = booked;
  let latest = '';
  for (const change of changes)
    if (change.effectiveFrom <= billingDate && change.effectiveFrom >= latest) {
      option = change.toOption;
      latest = change.effectiveFrom;
    }
  return option;
}

/** A switch defaults to the next 1st, so a month is billed under one option. */
export function defaultSwitchDate(today: string) {
  return monthStart(today, 1);
}

export type SwitchRefusal =
  | 'effective_date_past'
  | 'no_change'
  | 'later_switch_exists'
  | 'classroom_not_active';

/**
 * Whether a switch can be recorded. A switch may not start in the past (a
 * charged lesson keeps its option) or before a switch already scheduled, so
 * the history reads in order and never rewrites a planned change.
 */
export function switchRefusal(input: {
  today: string;
  effectiveFrom: string;
  toOption: TutoringPaymentOption;
  booked: TutoringPaymentOption;
  changes: readonly PaymentOptionChange[];
  status: string;
}): SwitchRefusal | null {
  if (input.status !== 'active') return 'classroom_not_active';
  if (input.effectiveFrom < input.today) return 'effective_date_past';
  if (input.changes.some((change) => change.effectiveFrom >= input.effectiveFrom))
    return 'later_switch_exists';
  if (
    paymentOptionOn(input.booked, input.changes, input.effectiveFrom) === input.toOption
  )
    return 'no_change';
  return null;
}

/** Every recorded switch for these classrooms, by enrollment. */
export async function readPaymentOptionChanges(
  prisma: Pick<PrismaClient, '$queryRaw'>,
  orgId: string,
  enrollmentIds: readonly string[],
): Promise<Map<string, PaymentOptionChange[]>> {
  const byEnrollment = new Map<string, PaymentOptionChange[]>();
  if (!enrollmentIds.length) return byEnrollment;
  const rows = await prisma.$queryRaw<
    Array<{
      enrollmentId: string;
      toOption: TutoringPaymentOption;
      effectiveFrom: string;
    }>
  >`
    select enrollment_id as "enrollmentId", to_option as "toOption",
           to_char(effective_from, 'YYYY-MM-DD') as "effectiveFrom"
      from public.tutoring_payment_option_changes
     where org_id = ${orgId}::uuid and enrollment_id = any(${[...enrollmentIds]}::uuid[])
  `;
  for (const { enrollmentId, ...change } of rows)
    byEnrollment.set(enrollmentId, [...(byEnrollment.get(enrollmentId) ?? []), change]);
  return byEnrollment;
}
