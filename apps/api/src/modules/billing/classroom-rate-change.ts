import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { ClassroomRatePriceVM } from '@iconicedu/shared-types';
import { getLocalDate } from '@iconicedu/utils';
import { enqueueBillingNotice } from './billing-notice-event';
import { familyPayableMinor } from './effective-lesson-quote';
import { enrollmentTermsOn, readEnrollmentChanges } from './lesson-change-terms';
import { parsePricingDate, readEffectiveLessonQuotes } from './tutoring-pricing-reader';
import { readTutorPay, type PayModels } from './tutor-pay-fx';
import { familyPricingForBooked } from './family-currency';
import { studentPricingOn } from './class-pay-share';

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
  /** ADR-042: set when the price is one student's rather than the whole class's. */
  learnerProfileId?: string | null;
  /** ADR-042: other prices of the same class or student saved with it, for the same date. */
  alongside?: Array<
    Pick<ClassroomRateCandidate, 'kind' | 'currency' | 'amount' | 'marginUnit'>
  >;
  /** The date asked for, YYYY-MM-DD. */
  effectiveFrom: string;
}

/** One family whose price a change moves. */
export interface FamilyRateChange {
  enrollmentId: string;
  familyId: string;
  /** The currency of `before` and `after`: the family's billing currency on the date. */
  currency: string;
  before: ClassroomRatePriceVM;
  after: ClassroomRatePriceVM;
}

export interface ClassroomRateChange extends FamilyRateChange {
  /** Every family whose price changes; a group class can have several (ADR-042 §4). */
  families: FamilyRateChange[];
  classroomTitle: string | null;
  noticeDays: number;
  requestedFrom: string;
  /** When the change starts: the requested date, or the notice date for an increase. */
  effectiveFrom: string;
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
  learnerProfileId: string;
  subjectId: string;
  gradeId: string | null;
  agreedHourlyMinor: number | null;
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
 * What a classroom rate or price does to the price of each family already
 * enrolled there (#369). Null when no family is enrolled or every price stays
 * the same: then nobody needs notice and the row applies as dated. A paused
 * family counts: they come back to the new price. In a group class the change
 * has one start for everyone: the latest any family needs (ADR-042 §4). With
 * several families `before` and `after` are the first one's.
 */
export async function readClassroomRateChange(
  db: Db,
  candidate: ClassroomRateCandidate,
  now: Date,
): Promise<ClassroomRateChange | null> {
  const { orgId, classroomId, learnerProfileId = null } = candidate;
  const enrollments = await db.$queryRaw<EnrolledClassroom[]>`
    select enrollment.id, space.title as "classroomTitle",
           enrollment.tutor_profile_id as "tutorProfileId",
           enrollment.learner_profile_id as "learnerProfileId",
           enrollment.subject_id as "subjectId", enrollment.grade_id as "gradeId",
           enrollment.agreed_hourly_minor as "agreedHourlyMinor",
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
       and (${learnerProfileId}::uuid is null
         or enrollment.learner_profile_id = ${learnerProfileId}::uuid)
     order by enrollment.created_at, enrollment.id
  `;
  const read = async (startsBy?: string) => {
    const changes: ClassroomRateChange[] = [];
    for (const enrollment of enrollments) {
      const change = await readEnrollmentRateChange(
        db,
        candidate,
        enrollment,
        now,
        startsBy,
      );
      if (change) changes.push(change);
    }
    return changes;
  };
  let changes = await read();
  const latest = changes
    .map((change) => change.effectiveFrom)
    .sort()
    .at(-1);
  if (changes.some((change) => change.effectiveFrom !== latest))
    changes = await read(latest);
  const [first] = changes;
  if (!first) return null;
  return {
    ...first,
    families: changes.flatMap((change) => change.families),
    blockedBy:
      changes
        .flatMap((change) => (change.blockedBy ? [change.blockedBy] : []))
        .sort()[0] ?? null,
    lockedStarts: new Set(changes.flatMap((change) => [...change.lockedStarts])),
  };
}

/** `startsBy` holds the change until another family's notice is over. */
async function readEnrollmentRateChange(
  db: Db,
  candidate: ClassroomRateCandidate,
  enrollment: EnrolledClassroom,
  now: Date,
  startsBy?: string,
): Promise<ClassroomRateChange | null> {
  const { orgId, classroomId, learnerProfileId = null } = candidate;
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
    const { share } = await studentPricingOn(db, {
      orgId,
      classroomId,
      enrollmentId: enrollment.id,
      learnerProfileId: enrollment.learnerProfileId,
      billingDate: date,
    });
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
          ...[candidate, ...(candidate.alongside ?? [])].map((row, index) => ({
            id: (index === 0 && candidate.id) || `candidate-${index}`,
            kind: row.kind,
            currency: row.currency,
            amount: row.amount,
            marginUnit: row.marginUnit ?? null,
            effectiveFrom: parsePricingDate(startsOn),
            approvedAt: now,
            subjectId: null,
            classroomId,
            learnerProfileId,
            billingFamilyId: null,
            label: null,
            taxInclusive: null,
            // Saved after every row there is, so it wins on its own date.
            createdAt: now,
          })),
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
          gradeId: terms.pricingGradeId,
          agreedHourlyMinor: terms.agreedHourlyMinor,
          qualifiedTutorProfileId: terms.pricingTutorProfileId,
          classroomId,
          learnerProfileId: enrollment.learnerProfileId,
          ...(share ? { payShares: new Map([[date, share]]) } : {}),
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
  const own = noticeEffectiveFrom({
    requestedFrom,
    today,
    noticeDays,
    increases: asked.after.familyMinor > asked.before.familyMinor,
  });
  const effectiveFrom = startsBy && startsBy > own ? startsBy : own;
  const moved = effectiveFrom !== requestedFrom;
  // Moving past another classroom rate would silently replace it, so staff decide.
  const [between] = moved
    ? await db.tutoringPricingSetting.findMany({
        where: {
          orgId,
          classroomId,
          learnerProfileId,
          ...(candidate.id ? { id: { not: candidate.id } } : {}),
          OR: [candidate, ...(candidate.alongside ?? [])].flatMap(
            ({ kind, currency }): Prisma.TutoringPricingSettingWhereInput[] =>
              kind === 'classroom_margin' || kind === 'classroom_family_price'
                ? // The classroom's margin and family price compete at one level (ADR-026).
                  [
                    {
                      currency,
                      kind: { in: ['classroom_margin', 'classroom_family_price'] },
                    },
                  ]
                : [
                    { currency, kind: 'classroom_rate' },
                    {
                      currency,
                      kind: 'tutor_classroom_rate',
                      tutorProfileId: asked.terms.pricingTutorProfileId,
                      approvedAt: { not: null },
                    },
                  ],
          ),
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
  const family: FamilyRateChange = {
    enrollmentId: enrollment.id,
    familyId: applied.terms.billingFamilyId,
    currency: applied.terms.currency,
    before: applied.before ?? asked.before,
    after: applied.after ?? asked.after,
  };
  return {
    ...family,
    families: [family],
    classroomTitle: enrollment.classroomTitle,
    noticeDays,
    requestedFrom,
    effectiveFrom,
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
 * Tells each family once per pricing row, in the transaction that puts the new
 * rate in force. Off while the organization gives no rate-change notice.
 */
export async function notifyClassroomRateChange(
  tx: Prisma.TransactionClient,
  orgId: string,
  settingId: string,
  classroomId: string,
  change: ClassroomRateChange | null,
) {
  if (!change || change.noticeDays === 0) return;
  for (const [index, family] of change.families.entries()) {
    if (family.before.familyMinor === family.after.familyMinor) continue;
    await enqueueBillingNotice(tx, {
      orgId,
      familyId: family.familyId,
      verb: 'billing.classroom.price_changed',
      dedupeKey: `billing_notice:rate_change:${settingId}${index ? `:${family.enrollmentId}` : ''}`,
      amountMinor: family.after.familyMinor,
      previousAmountMinor: family.before.familyMinor,
      // The amounts are the family's, in its billing currency, whatever the
      // pricing row's own currency.
      currency: family.currency,
      effectiveFrom: change.effectiveFrom,
      classroomTitle: change.classroomTitle,
      classroomId,
    });
  }
}
