import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { ClassroomRatePriceVM } from '@iconicedu/shared-types';
import { getLocalDate } from '@iconicedu/utils';
import { enqueueBillingNotice } from './billing-notice-event';
import { familyPayableMinor } from './effective-lesson-quote';
import { enrollmentTermsOn, readEnrollmentChanges } from './lesson-change-terms';
import { parsePricingDate, readEffectiveLessonQuotes } from './tutoring-pricing-reader';
import { payOn, readTutorPay, type PayModels } from './tutor-pay-fx';
import { academyCurrencyOf, familyPricingForBooked } from './family-currency';

type Db = Pick<
  Prisma.TransactionClient,
  | '$queryRaw'
  | 'tutoringPricingSetting'
  | 'orgBillingSetting'
  | 'familyCurrencySetting'
  | PayModels
>;

/** A classroom-level pricing row that is about to take effect. */
export interface ClassroomRateCandidate {
  /** Set once the row exists, so it is not compared with itself. */
  id?: string;
  orgId: string;
  kind:
    | 'classroom_rate'
    | 'classroom_margin'
    | 'tutor_classroom_rate'
    | 'classroom_family_price';
  classroomId: string;
  /** Only on `tutor_classroom_rate`: it counts only while this tutor teaches the classroom. */
  tutorProfileId?: string | null;
  currency: string;
  amount: number;
  marginUnit?: string | null;
  /** The date asked for, YYYY-MM-DD. */
  effectiveFrom: string;
}

export interface ClassroomRateChange {
  enrollmentId: string;
  familyId: string;
  classroomTitle: string | null;
  /** The currency of `before` and `after`: the family's billing currency on the date. */
  currency: string;
  noticeDays: number;
  requestedFrom: string;
  /** When the change starts: the requested date, or the notice date for an increase. */
  effectiveFrom: string;
  before: ClassroomRatePriceVM;
  after: ClassroomRatePriceVM;
  /** An existing classroom rate that starts between the two dates and blocks the move. */
  blockedBy: string | null;
  scheduleIds: string[];
  billingTimezone: string;
  billingStartDate: string;
  /** Lesson starts the booking quote priced: their price is locked (REQ-019). */
  lockedStarts: ReadonlySet<number>;
}

interface EnrolledClassroom {
  id: string;
  classroomTitle: string | null;
  tutorProfileId: string;
  subjectId: string;
  billingFamilyId: string;
  billingStartDate: string;
  pricedAt: Date;
  /** The hold's currency; `billingCurrency` is the class's currency now (ADR-035). */
  currency: string;
  billingCurrency: string;
  policySnapshot: { billingTimezone?: string; baseMinutes?: number };
  quote: { pricing?: Array<{ startAt: string }> };
  scheduleIds: string[];
  lessonMinutes: number | null;
}

export function addCalendarDays(date: string, days: number) {
  const next = parsePricingDate(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}

/**
 * When a price change may start. An increase waits for the notice date; a
 * decrease, or any change while the notice is off, keeps its own date.
 */
export function noticeEffectiveFrom(input: {
  requestedFrom: string;
  today: string;
  noticeDays: number;
  increases: boolean;
}) {
  const earliest = addCalendarDays(input.today, input.noticeDays);
  return input.noticeDays > 0 && input.increases && input.requestedFrom < earliest
    ? earliest
    : input.requestedFrom;
}

/**
 * What a classroom rate or margin does to the price of the family already
 * enrolled there (#369). Null when no family is enrolled or their price stays
 * the same: then nobody needs notice and the row applies as dated. A paused
 * family counts: they come back to the new price.
 */
export async function readClassroomRateChange(
  db: Db,
  candidate: ClassroomRateCandidate,
  now: Date,
): Promise<ClassroomRateChange | null> {
  const { orgId, classroomId } = candidate;
  const [enrollment] = await db.$queryRaw<EnrolledClassroom[]>`
    select enrollment.id, space.title as "classroomTitle",
           enrollment.tutor_profile_id as "tutorProfileId",
           enrollment.subject_id as "subjectId",
           enrollment.billing_family_id as "billingFamilyId",
           to_char(enrollment.billing_start_date, 'YYYY-MM-DD') as "billingStartDate",
           date_trunc('milliseconds', hold.created_at) + interval '1 millisecond' as "pricedAt",
           hold.currency, enrollment.billing_currency as "billingCurrency",
           enrollment.policy_snapshot as "policySnapshot", enrollment.quote,
           coalesce((select array_agg(schedule.id::text) from public.class_schedules schedule
              where schedule.org_id = enrollment.org_id and schedule.deleted_at is null
                and schedule.source_kind = 'class_session'
                and schedule.source_learning_space_id = enrollment.classroom_id),
             array[]::text[]) as "scheduleIds",
           (select round(extract(epoch from schedule.end_at - schedule.start_at) / 60)::int
              from public.class_schedules schedule
             where schedule.org_id = enrollment.org_id and schedule.deleted_at is null
               and schedule.source_kind = 'class_session'
               and schedule.source_learning_space_id = enrollment.classroom_id
             order by schedule.start_at desc limit 1) as "lessonMinutes"
      from public.tutoring_enrollments enrollment
      join public.booking_holds hold
        on hold.org_id = enrollment.org_id and hold.id = enrollment.hold_id
      join public.learning_spaces space
        on space.org_id = enrollment.org_id and space.id = enrollment.classroom_id
     where enrollment.org_id = ${orgId}::uuid and enrollment.classroom_id = ${classroomId}::uuid
       and enrollment.status in ('active', 'paused')
     limit 1
  `;
  if (!enrollment) return null;
  // Prices and margins are in the billing currency; a rate may be in the
  // tutor's pay currency instead (ADR-026), which is set by the month.
  if (candidate.currency !== enrollment.billingCurrency) {
    if (
      candidate.kind === 'classroom_margin' ||
      candidate.kind === 'classroom_family_price'
    )
      return null;
    const pay = await payOn(db, {
      orgId,
      tutorProfileId: candidate.tutorProfileId ?? enrollment.tutorProfileId,
      billingCurrency: enrollment.billingCurrency,
      // ADR-035: a tutor with no pay currency of their own is paid in the academy's.
      academyCurrency: (await academyCurrencyOf(db, orgId, now)) ?? undefined,
      lessonDate: now.toISOString().slice(0, 10),
      now,
    });
    if (pay?.payCurrency !== candidate.currency) return null;
  }

  const billingTimezone = enrollment.policySnapshot.billingTimezone ?? 'UTC';
  const today = getLocalDate(now.toISOString(), billingTimezone);
  if (!today) throw new RangeError('Invalid billing timezone');
  const settings = await db.orgBillingSetting.findFirst({
    where: { orgId, effectiveFrom: { lte: parsePricingDate(today) } },
    orderBy: { effectiveFrom: 'desc' },
    select: { rateChangeNoticeDays: true },
  });
  const noticeDays = settings?.rateChangeNoticeDays ?? 0;
  const changes =
    (await readEnrollmentChanges(db, orgId, [enrollment.id])).get(enrollment.id) ?? [];

  const pricesOn = async (date: string, startsOn: string) => {
    const terms = enrollmentTermsOn(enrollment, changes, date);
    // ADR-035: an enrollment billed in a family currency is priced as its
    // charges will be, with the academy's rules converted at the month's rate.
    const familyPricing = await familyPricingForBooked(db, {
      orgId,
      currency: terms.currency,
      lessonDates: [date],
      now,
    });
    const price = async (
      withCandidate: boolean,
    ): Promise<ClassroomRatePriceVM | null> => {
      const findMany = (async (args: Prisma.TutoringPricingSettingFindManyArgs) => {
        const rows = await db.tutoringPricingSetting.findMany(args);
        const others = rows.filter((row) => row.id !== candidate.id);
        const applies =
          candidate.kind !== 'tutor_classroom_rate' ||
          candidate.tutorProfileId === terms.pricingTutorProfileId;
        if (!withCandidate || !applies) return others;
        return [
          ...others,
          {
            id: candidate.id ?? 'candidate',
            kind: candidate.kind,
            currency: candidate.currency,
            amount: candidate.amount,
            marginUnit: candidate.marginUnit ?? null,
            effectiveFrom: parsePricingDate(startsOn),
            approvedAt: now,
            subjectId: null,
            classroomId,
            billingFamilyId: null,
            label: null,
            taxInclusive: null,
          },
        ];
      }) as unknown as Db['tutoringPricingSetting']['findMany'];
      const minutes =
        enrollment.lessonMinutes ?? enrollment.policySnapshot.baseMinutes ?? 60;
      const quotes = await readEffectiveLessonQuotes(
        { findMany },
        {
          orgId,
          currency: terms.currency,
          ...(familyPricing.academy
            ? {
                academy: familyPricing.academy,
                roundingStepMinor: familyPricing.roundingStepMinor,
              }
            : {}),
          subjectId: terms.pricingSubjectId,
          qualifiedTutorProfileId: terms.pricingTutorProfileId,
          classroomId,
          quotedAt: terms.repricedAt ?? enrollment.pricedAt,
          classroomSettingsAsOf: now,
          billingFamilyId: terms.billingFamilyId,
          baseMinutes: enrollment.policySnapshot.baseMinutes ?? minutes,
          lessonMinutes: minutes,
          pay: await readTutorPay(db, {
            orgId,
            tutorProfileId: terms.pricingTutorProfileId,
            billingCurrency: terms.currency,
            academyCurrency: familyPricing.academy?.currency,
            lessonDates: [date],
            now,
          }),
        },
        [date],
      );
      const snapshot = quotes.get(date)?.snapshot;
      return snapshot
        ? {
            familyMinor: familyPayableMinor(snapshot),
            tutorPayMinor: snapshot.tutorPayMinor,
            marginMinor: snapshot.marginMinor,
          }
        : null;
    };
    return { terms, before: await price(false), after: await price(true) };
  };

  const requestedFrom = candidate.effectiveFrom;
  const asked = await pricesOn(requestedFrom, requestedFrom);
  if (!asked.before || !asked.after) return null;
  if (asked.before.familyMinor === asked.after.familyMinor) return null;
  const effectiveFrom = noticeEffectiveFrom({
    requestedFrom,
    today,
    noticeDays,
    increases: asked.after.familyMinor > asked.before.familyMinor,
  });
  const moved = effectiveFrom !== requestedFrom;
  // Moving past another classroom rate would silently replace it, so staff decide.
  const [between] = moved
    ? await db.tutoringPricingSetting.findMany({
        where: {
          orgId,
          classroomId,
          currency: candidate.currency,
          ...(candidate.id ? { id: { not: candidate.id } } : {}),
          ...(candidate.kind === 'classroom_margin' ||
          candidate.kind === 'classroom_family_price'
            ? // The classroom's margin and family price compete at one level (ADR-026).
              { kind: { in: ['classroom_margin', 'classroom_family_price'] } }
            : {
                OR: [
                  { kind: 'classroom_rate' },
                  {
                    kind: 'tutor_classroom_rate',
                    tutorProfileId: asked.terms.pricingTutorProfileId,
                    approvedAt: { not: null },
                  },
                ],
              }),
          effectiveFrom: {
            gt: parsePricingDate(requestedFrom),
            lte: parsePricingDate(effectiveFrom),
          },
        },
        orderBy: { effectiveFrom: 'asc' },
        take: 1,
        select: { effectiveFrom: true },
      })
    : [];
  const applied = moved ? await pricesOn(effectiveFrom, effectiveFrom) : asked;
  return {
    enrollmentId: enrollment.id,
    familyId: applied.terms.billingFamilyId,
    classroomTitle: enrollment.classroomTitle,
    currency: applied.terms.currency,
    noticeDays,
    requestedFrom,
    effectiveFrom,
    before: applied.before ?? asked.before,
    after: applied.after ?? asked.after,
    blockedBy: between?.effectiveFrom.toISOString().slice(0, 10) ?? null,
    scheduleIds: enrollment.scheduleIds,
    billingTimezone,
    billingStartDate: enrollment.billingStartDate,
    lockedStarts: new Set(
      applied.terms.repricedAt
        ? []
        : (enrollment.quote?.pricing ?? []).map((entry) => Date.parse(entry.startAt)),
    ),
  };
}

/** Refuses a move that would replace a rate already agreed for a date in between. */
export function assertRateChangeCanMove(change: ClassroomRateChange | null) {
  if (change?.blockedBy) {
    throw new ConflictException(
      `This raises the family's price, so it needs ${change.noticeDays} days' notice and can start on ${change.effectiveFrom} at the earliest. Another rate for this classroom already starts on ${change.blockedBy}. Choose a later start date.`,
    );
  }
}

/** The new start date when notice moved the change; nothing when it kept its date. */
export function movedStart(change: ClassroomRateChange | null) {
  return change && change.effectiveFrom !== change.requestedFrom
    ? { effectiveFrom: change.effectiveFrom, noticeDays: change.noticeDays }
    : {};
}

/**
 * Tells the family once per pricing row, in the transaction that puts the new
 * rate in force. Off while the organization gives no rate-change notice.
 */
export async function notifyClassroomRateChange(
  tx: Prisma.TransactionClient,
  orgId: string,
  settingId: string,
  classroomId: string,
  currency: string,
  change: ClassroomRateChange | null,
) {
  if (!change || change.noticeDays === 0) return;
  if (change.before.familyMinor === change.after.familyMinor) return;
  await enqueueBillingNotice(tx, {
    orgId,
    familyId: change.familyId,
    verb: 'billing.classroom.price_changed',
    dedupeKey: `billing_notice:rate_change:${settingId}`,
    amountMinor: change.after.familyMinor,
    previousAmountMinor: change.before.familyMinor,
    // The amounts are the family's, in its billing currency, whatever the
    // pricing row's own currency.
    currency: change.currency ?? currency,
    effectiveFrom: change.effectiveFrom,
    classroomTitle: change.classroomTitle,
    classroomId,
  });
}
