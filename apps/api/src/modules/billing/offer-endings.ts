import type { Prisma } from '@prisma/client';
import {
  offerCountsOn,
  resolveOffers,
  type CountedEnrollment,
  type OfferCombinationRow,
  type OfferLessonScope,
  type OfferRuleRow,
} from './automatic-offers';
import { enqueueBillingNotice } from './billing-notice-event';
import { readOfferRules } from './monthly-offers.reader';

/**
 * ADR-023/ADR-024: when a class ends, the family's other classes can stop
 * qualifying for a family or weekly-plan saving. They keep it for the
 * rate-change notice period (ADR-018); this works out which savings end and
 * when, so the family hears about it now rather than on the bill.
 */

export interface FamilyClass extends CountedEnrollment, OfferLessonScope {
  enrollmentId: string;
  classroomTitle: string | null;
}

export interface EndingOffer {
  enrollmentId: string;
  billingFamilyId: string | null;
  classroomTitle: string | null;
  offerType: string;
  label: string;
  /** YYYY-MM-DD: the first lesson date without the saving. */
  endsOn: string;
}

function addDays(date: string, days: number) {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/**
 * The savings other classes lose because `leaving` ends on `effectiveFrom`:
 * offers each class has on the day the notice period runs out with the
 * leaving class still running, less those it has once the leaving class is gone.
 */
export function endingOffers(input: {
  rows: readonly OfferRuleRow[];
  combinations: readonly OfferCombinationRow[];
  classes: readonly FamilyClass[];
  leavingEnrollmentId: string;
  effectiveFrom: string;
  graceDays: number;
}): EndingOffer[] {
  const endsOn = addDays(input.effectiveFrom, Math.max(input.graceDays, 0));
  const staying = input.classes.map((row) =>
    row.enrollmentId === input.leavingEnrollmentId
      ? { ...row, withdrawnFrom: null }
      : row,
  );
  const leaving = input.classes.map((row) =>
    row.enrollmentId === input.leavingEnrollmentId
      ? { ...row, withdrawnFrom: input.effectiveFrom }
      : row,
  );
  const offersOn = (classes: readonly FamilyClass[], row: FamilyClass) =>
    resolveOffers(
      input.rows,
      input.combinations,
      row,
      offerCountsOn(classes, row, endsOn, input.graceDays),
      endsOn,
    ).applied;
  return input.classes.flatMap((row) => {
    if (row.enrollmentId === input.leavingEnrollmentId) return [];
    // Only classes still running when the saving would end.
    if (row.withdrawnWithoutDate || row.billingStartDate > endsOn) return [];
    if (row.withdrawnFrom && row.withdrawnFrom <= endsOn) return [];
    const after = new Set(offersOn(leaving, row).map((offer) => offer.offerType));
    return offersOn(staying, row)
      .filter((offer) => offer.offerType !== 'new_child' && !after.has(offer.offerType))
      .map((offer) => ({
        enrollmentId: row.enrollmentId,
        billingFamilyId: row.billingFamilyId ?? null,
        classroomTitle: row.classroomTitle,
        offerType: offer.offerType,
        label: offer.label,
        endsOn,
      }));
  });
}

/**
 * Writes a notice to each family whose saving ends because a class was
 * withdrawn, in the withdrawal's transaction. Returns the savings that end.
 */
export async function noticeEndingOffers(
  tx: Prisma.TransactionClient,
  input: {
    orgId: string;
    changeId: string;
    enrollmentId: string;
    effectiveFrom: string;
    now: Date;
  },
): Promise<EndingOffer[]> {
  const { rows, combinations } = await readOfferRules(tx, input.orgId, input.now);
  if (!rows.some((row) => row.offerType === 'family' || row.offerType === 'weekly_plan'))
    return [];
  const settings = await tx.orgBillingSetting.findFirst({
    where: { orgId: input.orgId, effectiveFrom: { lte: input.now } },
    orderBy: { effectiveFrom: 'desc' },
    select: { rateChangeNoticeDays: true },
  });
  const classes = await tx.$queryRaw<FamilyClass[]>`
    with leaving as (
      select learner_profile_id, billing_family_id
        from public.tutoring_enrollments
       where org_id = ${input.orgId}::uuid and id = ${input.enrollmentId}::uuid
    )
    select enrollment.id::text as "enrollmentId",
           enrollment.learner_profile_id::text as "learnerProfileId",
           enrollment.billing_family_id::text as "billingFamilyId",
           enrollment.subject_id::text as "subjectId",
           enrollment.tutor_profile_id::text as "tutorProfileId",
           enrollment.classroom_id::text as "classroomId",
           space.title as "classroomTitle",
           to_char(enrollment.billing_start_date, 'YYYY-MM-DD') as "billingStartDate",
           to_char(withdrawal.effective_from, 'YYYY-MM-DD') as "withdrawnFrom",
           (enrollment.status = 'withdrawn' and withdrawal.effective_from is null)
             as "withdrawnWithoutDate"
      from public.tutoring_enrollments enrollment
      cross join leaving
      left join public.learning_spaces space
        on space.org_id = enrollment.org_id and space.id = enrollment.classroom_id
      left join lateral (
        select min(change.effective_from) as effective_from
          from public.tutoring_enrollment_changes change
         where change.org_id = enrollment.org_id and change.enrollment_id = enrollment.id
           and change.kind = 'withdrawal'
      ) withdrawal on true
     where enrollment.org_id = ${input.orgId}::uuid
       and (enrollment.billing_family_id = leaving.billing_family_id
            or enrollment.learner_profile_id = leaving.learner_profile_id)
  `;
  const ending = endingOffers({
    rows,
    combinations,
    classes,
    leavingEnrollmentId: input.enrollmentId,
    effectiveFrom: input.effectiveFrom,
    graceDays: settings?.rateChangeNoticeDays ?? 0,
  });
  for (const offer of ending) {
    if (!offer.billingFamilyId) continue;
    await enqueueBillingNotice(tx, {
      orgId: input.orgId,
      familyId: offer.billingFamilyId,
      verb: 'billing.offer.ending',
      dedupeKey: `billing_notice:offer_ending:${input.changeId}:${offer.enrollmentId}:${offer.offerType}`,
      amountMinor: null,
      currency: null,
      effectiveFrom: offer.endsOn,
      classroomTitle: offer.classroomTitle,
      offerLabel: offer.label,
    });
  }
  return ending;
}
