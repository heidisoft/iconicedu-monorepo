import type { PrismaClient } from '@prisma/client';
import type { AppliedOfferVM, NextOfferVM } from '@iconicedu/shared-types';
import {
  nextWeeklyPlanOffer,
  offerCountsOn,
  resolveOffers,
  type CountedEnrollment,
  type OfferCombinationRow,
  type OfferLessonScope,
  type OfferRuleRow,
  type ResolvedOffers,
} from './automatic-offers';

export type OfferDb = Pick<
  PrismaClient,
  | '$queryRaw'
  | 'tutoringAutomaticOffer'
  | 'tutoringOfferCombinationRule'
  | 'orgBillingSetting'
>;

export interface OfferRequest {
  orgId: string;
  learnerProfileId: string;
  /** The billing family charged; without one the family offer cannot apply. */
  billingFamilyId?: string | null;
  lesson: OfferLessonScope;
  /** Offer rules published after this time are not read (like classroom settings). */
  settingsAsOf: Date;
  /**
   * While booking: the class being booked counts from this date (its first
   * lesson), as it will once it is an enrollment.
   */
  newClassFrom?: string;
}

export interface OfferContext {
  rows: OfferRuleRow[];
  combinations: OfferCombinationRow[];
  enrollments: CountedEnrollment[];
  graceDays: number;
}

const isoDate = (date: Date) => date.toISOString().slice(0, 10);

/** Loads what offers depend on. With no offer rules it reads nothing else. */
export async function readOfferContext(
  db: OfferDb,
  request: OfferRequest,
): Promise<OfferContext | null> {
  const offers = await db.tutoringAutomaticOffer.findMany({
    where: { orgId: request.orgId, createdAt: { lte: request.settingsAsOf } },
  });
  if (!offers.length) return null;
  const [combinations, settings, enrollments] = await Promise.all([
    db.tutoringOfferCombinationRule.findMany({
      where: { orgId: request.orgId, createdAt: { lte: request.settingsAsOf } },
    }),
    db.orgBillingSetting.findFirst({
      where: { orgId: request.orgId, effectiveFrom: { lte: request.settingsAsOf } },
      orderBy: { effectiveFrom: 'desc' },
      select: { rateChangeNoticeDays: true },
    }),
    db.$queryRaw<CountedEnrollment[]>`
      select enrollment.learner_profile_id::text as "learnerProfileId",
             enrollment.billing_family_id::text as "billingFamilyId",
             to_char(enrollment.billing_start_date, 'YYYY-MM-DD') as "billingStartDate",
             to_char(withdrawal.effective_from, 'YYYY-MM-DD') as "withdrawnFrom",
             (enrollment.status = 'withdrawn' and withdrawal.effective_from is null)
               as "withdrawnWithoutDate"
        from public.tutoring_enrollments enrollment
        left join lateral (
          select min(change.effective_from) as effective_from
            from public.tutoring_enrollment_changes change
           where change.org_id = enrollment.org_id
             and change.enrollment_id = enrollment.id
             and change.kind = 'withdrawal'
        ) withdrawal on true
       where enrollment.org_id = ${request.orgId}::uuid
         and (
           enrollment.learner_profile_id = ${request.learnerProfileId}::uuid
           or enrollment.billing_family_id = ${request.billingFamilyId ?? null}::uuid
         )
    `,
  ]);
  return {
    rows: offers.map((row) => ({
      id: row.id,
      offerType: row.offerType as OfferRuleRow['offerType'],
      scope: row.scope as OfferRuleRow['scope'],
      subjectId: row.subjectId,
      tutorProfileId: row.tutorProfileId,
      classroomId: row.classroomId,
      enabled: row.enabled,
      minCount: row.minCount,
      basisPoints: row.basisPoints,
      label: row.label,
      effectiveFrom: isoDate(row.effectiveFrom),
    })),
    combinations: combinations.map((row) => ({
      id: row.id,
      mode: row.mode as OfferCombinationRow['mode'],
      capBasisPoints: row.capBasisPoints,
      effectiveFrom: isoDate(row.effectiveFrom),
    })),
    enrollments,
    graceDays: settings?.rateChangeNoticeDays ?? 0,
  };
}

function countedEnrollments(context: OfferContext, request: OfferRequest) {
  if (!request.newClassFrom) return context.enrollments;
  return [
    ...context.enrollments,
    {
      learnerProfileId: request.learnerProfileId,
      billingFamilyId: request.billingFamilyId ?? '',
      billingStartDate: request.newClassFrom,
      withdrawnFrom: null,
    },
  ];
}

/** The offers each lesson date gets. */
export function offersByDate(
  context: OfferContext | null,
  request: OfferRequest,
  dates: readonly string[],
): Map<string, ResolvedOffers> {
  const result = new Map<string, ResolvedOffers>();
  if (!context) return result;
  const enrollments = countedEnrollments(context, request);
  for (const date of dates) {
    const counts = offerCountsOn(enrollments, request, date, context.graceDays);
    const resolved = resolveOffers(
      context.rows,
      context.combinations,
      request.lesson,
      counts,
      date,
    );
    if (resolved.rules.length) result.set(date, resolved);
  }
  return result;
}

/** Discount rules by date, for the price reader. */
export function offerRulesOf(offers: ReadonlyMap<string, ResolvedOffers>) {
  return new Map([...offers].map(([date, resolved]) => [date, resolved.rules]));
}

/** The distinct offers across a booking's lessons, largest first. */
export function appliedOffersOf(
  offers: ReadonlyMap<string, ResolvedOffers>,
): AppliedOfferVM[] {
  const seen = new Map<string, AppliedOfferVM>();
  for (const resolved of offers.values())
    for (const offer of resolved.applied) {
      const known = seen.get(offer.offerType);
      if (!known || offer.basisPoints > known.basisPoints)
        seen.set(offer.offerType, offer);
    }
  return [...seen.values()].sort((a, b) => b.basisPoints - a.basisPoints);
}

/** While booking: the weekly-plan saving one more class would reach. */
export function nextOfferForBooking(
  context: OfferContext | null,
  request: OfferRequest & { newClassFrom: string },
): NextOfferVM | null {
  if (!context) return null;
  const counts = offerCountsOn(
    countedEnrollments(context, request),
    request,
    request.newClassFrom,
    context.graceDays,
  );
  return nextWeeklyPlanOffer(
    context.rows,
    request.lesson,
    counts.learnerWeeklyClasses,
    request.newClassFrom,
  );
}

/** Reads and resolves offers for some lesson dates in one step. */
export async function readOffersForDates(
  db: OfferDb,
  request: OfferRequest,
  dates: readonly string[],
) {
  return offersByDate(await readOfferContext(db, request), request, dates);
}

/** The academy-wide family offer in effect today, for the add-a-child prompt. */
export async function readAcademyFamilyOffer(
  db: Pick<PrismaClient, 'tutoringAutomaticOffer'>,
  orgId: string,
  now: Date,
) {
  const today = isoDate(now);
  const row = await db.tutoringAutomaticOffer.findFirst({
    where: {
      orgId,
      offerType: 'family',
      scope: 'organization',
      effectiveFrom: { lte: new Date(`${today}T00:00:00.000Z`) },
      createdAt: { lte: now },
    },
    orderBy: { effectiveFrom: 'desc' },
  });
  return row?.enabled
    ? { label: row.label, basisPoints: row.basisPoints, minChildren: row.minCount }
    : null;
}
