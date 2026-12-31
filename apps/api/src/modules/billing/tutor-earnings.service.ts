import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { getLocalDate } from '@iconicedu/utils';
import type {
  ApproveTutorPayoutPayload,
  MarginReportGroup,
  MarginReportRowVM,
  MarginReportVM,
  PublishPayTimingOverridePayload,
  RecordTutorPayoutPayload,
  ResolveCoverUpPayload,
  StaffCoverUpsVM,
  StaffCoverUpVM,
  TutorEarningsExportVM,
  TutorEarningsPeriodVM,
  TutorEarningsReportVM,
  TutorEarningsVM,
  TutorPayoutMethod,
  TutorPayoutReviewsVM,
  TutorPayoutVM,
  TutorPayTimingOverrideVM,
  VoidTutorPayoutPayload,
  StaffTutorEarningsVM,
} from '@iconicedu/shared-types';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { postLedgerOperation } from './credit-ledger.repository';
import { listScheduledOccurrences, type OccurrenceLister } from './lesson-charge.reader';
import { enqueueTutorPayoutNotice } from './tutor-pay.repository';
import { requireBillingStaff } from './require-billing-staff';
import { loadOrgAccess } from '@iconicedu/api/lib/auth/org-access';
import {
  buildTutorEarningsPeriods,
  coverUpAmounts,
  coverUpsOwedBy,
  coveringPayOf,
  payrollCsv,
  type EarningFacts,
} from './tutor-earnings-plan';
import {
  isMonth,
  monthStartDate,
  readEarningFacts,
  readEarningsSettings,
} from './tutor-earnings.reader';
import {
  approvalKey,
  buildPayoutReview,
  hasPay,
  payoutFingerprint,
  readLessonEvidence,
  readPayoutApprovals,
} from './tutor-payout-review';
import { parsePricingDate, readEffectiveLessonQuotes } from './tutoring-pricing-reader';
import { payToBillingMinor, readTutorPay } from './tutor-pay-fx';
import { familyPricingForBooked } from './family-currency';
import { recordBillingAudit } from '@iconicedu/api/modules/audit/billing-audit';
import { studentPricingOn } from './class-pay-share';
import { shareOfClassPay } from './lesson-price';

const SOURCE = 'billing-api';

function requireMonth(month: string) {
  if (!isMonth(month)) throw new BadRequestException('Month must be YYYY-MM');
  return month;
}

function requireDate(date: string, label: string) {
  try {
    parsePricingDate(date);
  } catch {
    throw new BadRequestException(`Invalid ${label}`);
  }
  return date;
}

function requirePayoutDates(input: { paidOn: string; periodMonth?: string }) {
  requireDate(input.paidOn, 'payment date');
  if (input.periodMonth) requireMonth(input.periodMonth);
}

/** What a tutor was already paid in one currency, without voided payouts. */
function paidOut(
  payouts: readonly TutorPayoutVM[],
  tutorProfileId: string,
  currency: string,
) {
  return payouts
    .filter(
      (payout) =>
        !payout.voided &&
        payout.tutorProfileId === tutorProfileId &&
        payout.currency === currency,
    )
    .reduce((total, payout) => total + payout.amountMinor, 0);
}

/** Every tutor with something in the facts. */
function tutorsIn(facts: EarningFacts) {
  return [
    ...new Set([
      ...facts.charges.map((row) => row.tutorProfileId),
      ...facts.coverUps.flatMap((row) => [
        row.originalTutorProfileId,
        row.coveringTutorProfileId,
      ]),
      ...facts.locks.map((row) => row.tutorProfileId),
      ...facts.occurrences.map((row) => row.tutorProfileId),
      ...facts.lateCancels.map((row) => row.tutorProfileId),
    ]),
  ];
}

/**
 * Tutor earnings (TASK-030, TASK-031, REQ-020): the tutor's own Earnings view,
 * the staff all-tutors and margin reports, the payroll CSV, recorded payouts,
 * cover-ups and pay-timing overrides. Every figure is built from lesson charges
 * by `buildTutorEarningsPeriods`, so the tutor view, report and CSV agree.
 */
@Injectable()
export class TutorEarningsService {
  private listOccurrences: OccurrenceLister = listScheduledOccurrences;

  constructor(private readonly prisma: PrismaService) {}

  /** Test seam for the schedule expansion, which otherwise calls Supabase. */
  useOccurrenceLister(lister: OccurrenceLister) {
    this.listOccurrences = lister;
  }

  private async requireTutor(authUserId: string, orgId: string) {
    const tutors = await this.prisma.$queryRaw<Array<{ id: string }>>`
      select profile.id
        from public.accounts account
        join public.profiles profile on profile.org_id = account.org_id and profile.account_id = account.id
        join public.educator_profiles tutor on tutor.org_id = profile.org_id and tutor.profile_id = profile.id
       where account.org_id = ${orgId}::uuid and account.auth_user_id = ${authUserId}::uuid
         and account.status = 'active' and account.deleted_at is null
         and profile.kind = 'educator' and profile.deleted_at is null and tutor.deleted_at is null
       limit 2
    `;
    if (tutors.length !== 1)
      throw new ForbiddenException('Active tutor account required');
    return tutors[0]!.id;
  }

  private async tutorNames(orgId: string, ids: readonly string[]) {
    if (!ids.length) return new Map<string, string | null>();
    const rows = await this.prisma.$queryRaw<Array<{ id: string; name: string | null }>>`
      select id, coalesce(nullif(display_name, ''), first_name) as name from public.profiles
       where org_id = ${orgId}::uuid and id = any(${[...ids]}::uuid[])
    `;
    return new Map(rows.map((row) => [row.id, row.name]));
  }

  private async today(orgId: string, now: Date) {
    const settings = await readEarningsSettings(this.prisma, orgId, now);
    const today =
      getLocalDate(now.toISOString(), settings.billingTimezone) ??
      now.toISOString().slice(0, 10);
    return { settings, today };
  }

  private async periodsFor(
    orgId: string,
    months: string[],
    tutorProfileId: string | null,
    now: Date,
  ) {
    const { settings, today } = await this.today(orgId, now);
    const facts = await readEarningFacts(
      this.prisma,
      {
        orgId,
        fromMonth: months[0]!,
        toMonth: months.at(-1)!,
        tutorProfileId,
        timezone: settings.billingTimezone,
        now,
      },
      this.listOccurrences,
    );
    const build = (tutor: string, showFamilyPrice: boolean, forStaff = false) =>
      months.flatMap((month) =>
        buildTutorEarningsPeriods({
          tutorProfileId: tutor,
          month,
          facts,
          showFamilyPrice,
          today,
          showBillingEquivalent: forStaff,
        }),
      );
    return { settings, today, facts, build };
  }

  /** The signed-in tutor's estimated pay for the current and next month, or one month. */
  async myEarnings(
    authUserId: string,
    orgId: string,
    month?: string,
    now = new Date(),
  ): Promise<TutorEarningsVM> {
    const tutorProfileId = await this.requireTutor(authUserId, orgId);
    const { today: localToday } = await this.today(orgId, now);
    const current = localToday.slice(0, 7);
    const months = month
      ? [requireMonth(month)]
      : [current, monthStartDate(current, 1).slice(0, 7)];
    const { today, facts, build } = await this.periodsFor(
      orgId,
      months,
      tutorProfileId,
      now,
    );
    return {
      tutorProfileId,
      // ADR-026: tutors never see what families pay; only staff do.
      periods: build(tutorProfileId, false),
      coverUpsOwed: coverUpsOwedBy(tutorProfileId, facts.coverUps, today),
      payouts: await this.readPayouts(orgId, { tutorProfileId }),
    };
  }

  /**
   * Staff: one tutor's estimated pay for the current and next month (or one month), with
   * their cover-ups and payouts. `billing.view` from the role or from a team that looks after
   * the tutor (ADR-037). Only the role sees family prices, which give away the margin.
   */
  async tutorEarnings(
    authUserId: string,
    orgId: string,
    tutorProfileId: string,
    month?: string,
    now = new Date(),
  ): Promise<StaffTutorEarningsVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.view', { tutorProfileId });
    await this.requireEducatorProfile(orgId, tutorProfileId);
    const showsFamilyPrice = (
      await loadOrgAccess(authUserId, orgId)
    ).permissions.includes('billing.view');
    const { today: localToday } = await this.today(orgId, now);
    const current = localToday.slice(0, 7);
    const months = month
      ? [requireMonth(month)]
      : [current, monthStartDate(current, 1).slice(0, 7)];
    const { today, facts, build } = await this.periodsFor(
      orgId,
      months,
      tutorProfileId,
      now,
    );
    return {
      tutorProfileId,
      showsFamilyPrice,
      periods: build(tutorProfileId, showsFamilyPrice, showsFamilyPrice),
      coverUpsOwed: coverUpsOwedBy(tutorProfileId, facts.coverUps, today),
      payouts: await this.readPayouts(orgId, { tutorProfileId }),
    };
  }

  private async staffPeriods(orgId: string, month: string, now: Date) {
    const { facts, build } = await this.periodsFor(orgId, [month], null, now);
    const tutors = tutorsIn(facts);
    const names = await this.tutorNames(orgId, tutors);
    return tutors
      .map((tutorProfileId) => ({
        tutorProfileId,
        tutorName: names.get(tutorProfileId) ?? null,
        // Staff always see the family price, and the billing-currency equivalent.
        periods: build(tutorProfileId, true, true),
      }))
      .sort((a, b) => (a.tutorName ?? '').localeCompare(b.tutorName ?? ''));
  }

  /** Staff: every tutor's month, with what was paid out. */
  async report(
    authUserId: string,
    orgId: string,
    month: string,
    now = new Date(),
  ): Promise<TutorEarningsReportVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    requireMonth(month);
    const tutors = await this.staffPeriods(orgId, month, now);
    const payouts = await this.readPayouts(orgId, { month });
    return {
      month,
      rows: tutors.flatMap((tutor) =>
        tutor.periods.map((period: TutorEarningsPeriodVM) => ({
          tutorProfileId: tutor.tutorProfileId,
          tutorName: tutor.tutorName,
          currency: period.currency,
          totals: period.totals,
          ...(period.billingCurrency && period.billingTotals
            ? {
                billingCurrency: period.billingCurrency,
                billingTotals: period.billingTotals,
              }
            : {}),
          paidOutMinor: paidOut(payouts, tutor.tutorProfileId, period.currency),
          lessonCount:
            period.payable.length +
            period.waitingForFamilyPayment.length +
            period.other.length,
        })),
      ),
    };
  }

  /**
   * Staff: the payroll CSV, payable items only. Payroll pays from it, so a tutor whose
   * month isn't approved is left out and named (ADR-044).
   */
  async exportPayroll(
    authUserId: string,
    orgId: string,
    month: string,
    now = new Date(),
  ): Promise<TutorEarningsExportVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    requireMonth(month);
    const tutors = await this.staffPeriods(orgId, month, now);
    const approvals = await readPayoutApprovals(this.prisma, orgId, month);
    const approved = (tutorProfileId: string, period: TutorEarningsPeriodVM) =>
      approvals.get(approvalKey(tutorProfileId, period.currency))?.fingerprint ===
      payoutFingerprint(period);
    return {
      filename: `tutor-payroll-${month}.csv`,
      csv: payrollCsv(
        tutors.map((tutor) => ({
          ...tutor,
          periods: tutor.periods.filter((period) =>
            approved(tutor.tutorProfileId, period),
          ),
        })),
      ),
      notApproved: tutors
        .filter((tutor) =>
          tutor.periods.some(
            (period) => hasPay(period) && !approved(tutor.tutorProfileId, period),
          ),
        )
        .map((tutor) => tutor.tutorName ?? 'Tutor'),
    };
  }

  /**
   * Staff: margin by tutor, subject or classroom for a month's billable
   * lessons, flagging lessons where discounts exceeded the margin (REQ-014).
   */
  async marginReport(
    authUserId: string,
    orgId: string,
    month: string,
    groupBy: MarginReportGroup,
  ): Promise<MarginReportVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    requireMonth(month);
    const rows = await this.prisma.$queryRaw<
      Array<{
        chargeId: string;
        occurrenceKey: Date;
        currency: string;
        tutorId: string;
        tutorName: string | null;
        subjectId: string | null;
        subjectName: string | null;
        classroomId: string | null;
        classroomTitle: string | null;
        learnerName: string | null;
        familyPriceMinor: bigint;
        tutorPayMinor: bigint;
        marginMinor: bigint;
        discountMinor: bigint;
      }>
    >`
      with current_charge as (
        select distinct on (charge.enrollment_id, charge.occurrence_key) charge.*
          from public.lesson_charges charge
         where charge.org_id = ${orgId}::uuid
           and charge.billing_date >= ${monthStartDate(month)}::date
           and charge.billing_date < ${monthStartDate(month, 1)}::date
         order by charge.enrollment_id, charge.occurrence_key, charge.version desc
      )
      select charge.id as "chargeId", charge.occurrence_key as "occurrenceKey", charge.currency,
             charge.tutor_profile_id as "tutorId",
             (select coalesce(nullif(p.display_name, ''), p.first_name) from public.profiles p
               where p.id = charge.tutor_profile_id) as "tutorName",
             enrollment.subject_id as "subjectId",
             (select subject.subject from public.org_subject_catalog subject
               where subject.org_id = enrollment.org_id and subject.id = enrollment.subject_id)
               as "subjectName",
             charge.classroom_id as "classroomId",
             (select room.title from public.learning_spaces room where room.id = charge.classroom_id)
               as "classroomTitle",
             (select coalesce(nullif(p.display_name, ''), p.first_name) from public.profiles p
               where p.id = charge.learner_profile_id) as "learnerName",
             charge.family_price_minor as "familyPriceMinor",
             charge.tutor_pay_minor as "tutorPayMinor",
             charge.margin_minor as "marginMinor", charge.discount_minor as "discountMinor"
        from current_charge charge
        join public.tutoring_enrollments enrollment
          on enrollment.org_id = charge.org_id and enrollment.id = charge.enrollment_id
       where charge.outcome = 'billable'
       order by charge.occurrence_key
    `;
    // #370: shares paid for forgiven late cancellations, in the month they were earned.
    const lateCancels = await this.prisma.$queryRaw<
      Array<Omit<(typeof rows)[number], 'chargeId'> & { costMinor: bigint }>
    >`
      select change.tutor_share_currency as currency, change.tutor_share_minor as "costMinor",
             change.tutor_share_profile_id as "tutorId",
             (select coalesce(nullif(p.display_name, ''), p.first_name) from public.profiles p
               where p.id = change.tutor_share_profile_id) as "tutorName",
             enrollment.subject_id as "subjectId",
             (select subject.subject from public.org_subject_catalog subject
               where subject.org_id = enrollment.org_id and subject.id = enrollment.subject_id)
               as "subjectName",
             enrollment.classroom_id as "classroomId",
             (select room.title from public.learning_spaces room
               where room.id = enrollment.classroom_id) as "classroomTitle"
        from public.tutoring_lesson_changes change
        join public.tutoring_enrollments enrollment
          on enrollment.org_id = change.org_id and enrollment.id = change.enrollment_id
       where change.org_id = ${orgId}::uuid and change.tutor_share_minor > 0
         and change.tutor_share_on >= ${monthStartDate(month)}::date
         and change.tutor_share_on < ${monthStartDate(month, 1)}::date
    `;
    const groups = new Map<string, MarginReportRowVM>();
    const lossLessons: MarginReportVM['lossLessons'] = [];
    const groupFor = (
      row: Pick<
        (typeof rows)[number],
        | 'currency'
        | 'tutorId'
        | 'tutorName'
        | 'subjectId'
        | 'subjectName'
        | 'classroomId'
        | 'classroomTitle'
      >,
    ) => {
      const [groupId, groupName] =
        groupBy === 'tutor'
          ? [row.tutorId, row.tutorName]
          : groupBy === 'subject'
            ? [row.subjectId, row.subjectName]
            : [row.classroomId, row.classroomTitle];
      const key = `${groupId}|${row.currency}`;
      const group: MarginReportRowVM = groups.get(key) ?? {
        groupId,
        groupName,
        currency: row.currency,
        lessonCount: 0,
        familyPriceMinor: 0,
        tutorPayMinor: 0,
        marginMinor: 0,
        discountMinor: 0,
        lateCancelCostMinor: 0,
        netMarginMinor: 0,
        lossLessonCount: 0,
      };
      groups.set(key, group);
      return group;
    };
    for (const row of rows) {
      const group = groupFor(row);
      const margin = Number(row.marginMinor);
      const discount = Number(row.discountMinor);
      group.lessonCount += 1;
      group.familyPriceMinor += Number(row.familyPriceMinor);
      group.tutorPayMinor += Number(row.tutorPayMinor);
      group.marginMinor += margin;
      group.discountMinor += discount;
      group.netMarginMinor += margin - discount;
      if (discount > margin) {
        group.lossLessonCount += 1;
        lossLessons.push({
          chargeId: row.chargeId,
          startAt: row.occurrenceKey.toISOString(),
          tutorName: row.tutorName,
          learnerName: row.learnerName,
          marginMinor: margin,
          discountMinor: discount,
        });
      }
    }
    for (const row of lateCancels) {
      const group = groupFor(row);
      group.lateCancelCostMinor += Number(row.costMinor);
      group.netMarginMinor -= Number(row.costMinor);
    }
    return {
      month,
      groupBy,
      rows: [...groups.values()].sort((a, b) => a.netMarginMinor - b.netMarginMinor),
      lossLessons,
    };
  }

  // ---------------------------------------------------------------- payouts

  private async readPayouts(
    orgId: string,
    filter: { tutorProfileId?: string; month?: string },
  ): Promise<TutorPayoutVM[]> {
    const from = filter.month ? monthStartDate(filter.month) : null;
    const to = filter.month ? monthStartDate(filter.month, 1) : null;
    const rows = await this.prisma.$queryRaw<
      Array<{
        id: string;
        tutorProfileId: string;
        tutorName: string | null;
        currency: string;
        amountMinor: bigint;
        paidOn: string;
        method: TutorPayoutMethod;
        reference: string | null;
        periodMonth: string | null;
        note: string | null;
        createdAt: Date;
        voidedAt: Date | null;
        voidReason: string | null;
        replacesPayoutId: string | null;
        replacedByPayoutId: string | null;
      }>
    >`
      select payout.id, payout.tutor_profile_id as "tutorProfileId",
             (select coalesce(nullif(p.display_name, ''), p.first_name) from public.profiles p
               where p.id = payout.tutor_profile_id) as "tutorName",
             payout.currency, payout.amount_minor as "amountMinor",
             to_char(payout.paid_on, 'YYYY-MM-DD') as "paidOn", payout.method, payout.reference,
             to_char(payout.period_month, 'YYYY-MM') as "periodMonth", payout.note,
             payout.created_at as "createdAt",
             void.created_at as "voidedAt", void.reason as "voidReason",
             payout.replaces_payout_id as "replacesPayoutId",
             (select replacement.id from public.tutor_payouts replacement
               where replacement.org_id = payout.org_id
                 and replacement.replaces_payout_id = payout.id) as "replacedByPayoutId"
        from public.tutor_payouts payout
        left join public.tutor_payout_voids void
          on void.org_id = payout.org_id and void.payout_id = payout.id
       where payout.org_id = ${orgId}::uuid
         and (${filter.tutorProfileId ?? null}::uuid is null
              or payout.tutor_profile_id = ${filter.tutorProfileId ?? null}::uuid)
         and (${from}::date is null
              or coalesce(payout.period_month, date_trunc('month', payout.paid_on)::date)
                 between ${from}::date and ${to}::date - 1)
       order by payout.paid_on desc, payout.created_at desc
       limit 200
    `;
    return rows.map(({ voidedAt, voidReason, ...row }) => ({
      ...row,
      amountMinor: Number(row.amountMinor),
      createdAt: row.createdAt.toISOString(),
      voided: voidedAt ? { at: voidedAt.toISOString(), reason: voidReason ?? '' } : null,
    }));
  }

  async listPayouts(authUserId: string, orgId: string, month?: string) {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    return {
      payouts: await this.readPayouts(orgId, month ? { month: requireMonth(month) } : {}),
    };
  }

  /** Staff: what each tutor would be paid for a month, who confirmed it, and its approval. */
  async payoutReviews(
    authUserId: string,
    orgId: string,
    month: string,
    now = new Date(),
  ): Promise<TutorPayoutReviewsVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    requireMonth(month);
    const [tutors, payouts, approvals] = await Promise.all([
      this.staffPeriods(orgId, month, now),
      this.readPayouts(orgId, { month }),
      readPayoutApprovals(this.prisma, orgId, month),
    ]);
    const evidence = await readLessonEvidence(
      this.prisma,
      orgId,
      tutors.flatMap((tutor) => tutor.periods),
    );
    return {
      month,
      reviews: tutors.flatMap(({ tutorProfileId, tutorName, periods }) =>
        periods.map((period) =>
          buildPayoutReview({
            tutorProfileId,
            tutorName,
            period,
            paidOutMinor: paidOut(payouts, tutorProfileId, period.currency),
            evidence,
            approval: approvals.get(approvalKey(tutorProfileId, period.currency)),
          }),
        ),
      ),
    };
  }

  /** One tutor's month in one currency as it stands now, empty when nothing is in it. */
  private async currentPeriod(
    orgId: string,
    tutorProfileId: string,
    month: string,
    currency: string,
    now: Date,
  ) {
    const { build } = await this.periodsFor(orgId, [month], tutorProfileId, now);
    const period = build(tutorProfileId, false).find(
      (item) => item.currency === currency,
    );
    return {
      payableMinor: period?.totals.payableMinor ?? 0,
      lessonCount: period?.payable.length ?? 0,
      fingerprint: payoutFingerprint(
        period ?? { month, currency, payable: [], adjustments: [] },
      ),
    };
  }

  /**
   * ADR-044: staff approve a tutor's month for payment. The fingerprint says what they
   * were looking at, so nothing that changed meanwhile is approved unseen.
   */
  async approvePayout(
    authUserId: string,
    orgId: string,
    input: ApproveTutorPayoutPayload,
    now = new Date(),
  ) {
    const actorId = await requireBillingStaff(authUserId, orgId, 'billing.close');
    const month = requireMonth(input.month);
    const { tutorProfileId, currency } = input;
    await this.requireEducatorProfile(orgId, tutorProfileId);
    const current = await this.currentPeriod(orgId, tutorProfileId, month, currency, now);
    if (current.fingerprint !== input.fingerprint)
      throw new ConflictException({
        code: 'payout_review_changed',
        message: 'The lessons or amounts changed. Check them again before approving.',
      });
    const note = input.note?.trim() || null;
    return this.prisma.$transaction(async (tx) => {
      const { id } = await tx.tutorPayoutReview.create({
        data: {
          orgId,
          tutorProfileId,
          periodMonth: new Date(`${month}-01T00:00:00.000Z`),
          currency,
          approvedMinor: BigInt(current.payableMinor),
          lessonCount: current.lessonCount,
          fingerprint: current.fingerprint,
          note,
          reviewedByAccountId: actorId,
        },
        select: { id: true },
      });
      await recordBillingAudit(tx, {
        orgId,
        actorKind: 'staff',
        actorId,
        action: 'tutor_payout_approved',
        targetId: id,
        reason: note ?? 'Tutor pay approved for payment',
        requestSource: SOURCE,
        beforeValues: {},
        afterValues: {
          tutorProfileId,
          month,
          currency,
          approvedMinor: current.payableMinor,
          lessonCount: current.lessonCount,
        },
      });
      return { id };
    });
  }

  /**
   * Refuses a payout for a month staff have not approved as it stands now. Paying more
   * than was approved (a passed-on gift, an expense) needs a note saying why.
   */
  private async requireApprovedPayout(
    orgId: string,
    input: RecordTutorPayoutPayload,
    now: Date,
  ) {
    const { tutorProfileId, currency, periodMonth } = input;
    if (!periodMonth)
      throw new BadRequestException('Choose the month this payout is for.');
    const [current, approvals, payouts] = await Promise.all([
      this.currentPeriod(orgId, tutorProfileId, periodMonth, currency, now),
      readPayoutApprovals(this.prisma, orgId, periodMonth),
      this.readPayouts(orgId, { tutorProfileId, month: periodMonth }),
    ]);
    const approval = approvals.get(approvalKey(tutorProfileId, currency));
    if (approval?.fingerprint !== current.fingerprint)
      throw new ConflictException({
        code: 'payout_not_approved',
        message: approval
          ? 'This month changed after it was approved. Check it again before paying.'
          : 'Check and approve this tutor’s month before paying.',
      });
    const left = current.payableMinor - paidOut(payouts, tutorProfileId, currency);
    if (input.amountMinor > left && !input.note?.trim())
      throw new BadRequestException({
        code: 'payout_over_approved',
        message: 'This is more than was approved. Add a note saying why.',
      });
  }

  /** Staff record a payout made outside the app (MVP: no transfers), audited. */
  async recordPayout(
    authUserId: string,
    orgId: string,
    input: RecordTutorPayoutPayload,
    now = new Date(),
  ) {
    const actorId = await requireBillingStaff(authUserId, orgId, 'billing.close');
    requirePayoutDates(input);
    await this.requireEducatorProfile(orgId, input.tutorProfileId);
    await this.requireApprovedPayout(orgId, input, now);
    return this.prisma.$transaction((tx) =>
      this.writePayout(tx, orgId, actorId, input, null),
    );
  }

  /**
   * TASK-031: void a payout recorded in error, optionally recording the
   * corrected payout in the same transaction. The original row is kept
   * (CON-008); reports stop counting it. A payout is voided once, and a voided
   * payout cannot be corrected twice. A correction upwards is more money, so it needs
   * an approved month like any payout.
   */
  async voidPayout(
    authUserId: string,
    orgId: string,
    payoutId: string,
    input: VoidTutorPayoutPayload,
    now = new Date(),
  ) {
    const actorId = await requireBillingStaff(authUserId, orgId, 'billing.close');
    const reason = input.reason.trim();
    if (!reason) throw new BadRequestException('Give a reason for voiding the payout.');
    if (input.replacement) {
      requirePayoutDates(input.replacement);
      const wrong = await this.prisma.tutorPayout.findFirst({
        where: { orgId, id: payoutId },
        select: { tutorProfileId: true, amountMinor: true, currency: true },
      });
      if (
        wrong &&
        (input.replacement.currency !== wrong.currency ||
          BigInt(input.replacement.amountMinor) > wrong.amountMinor)
      )
        await this.requireApprovedPayout(
          orgId,
          {
            ...input.replacement,
            tutorProfileId: wrong.tutorProfileId,
            // The voided payout still counts as paid here, and the reason explains the rest.
            note: input.replacement.note ?? reason,
          },
          now,
        );
    }
    return this.prisma.$transaction(async (tx) => {
      const [payout] = await tx.$queryRaw<
        Array<{
          id: string;
          tutorProfileId: string;
          amountMinor: bigint;
          currency: string;
        }>
      >`
        select id, tutor_profile_id as "tutorProfileId", amount_minor as "amountMinor", currency
          from public.tutor_payouts
         where org_id = ${orgId}::uuid and id = ${payoutId}::uuid
         for update
      `;
      if (!payout) throw new NotFoundException('Payout not found');
      const existing = await tx.tutorPayoutVoid.findUnique({
        where: { orgId_payoutId: { orgId, payoutId } },
        select: { payoutId: true },
      });
      if (existing)
        throw new ConflictException({
          code: 'payout_already_voided',
          message: 'This payout was already voided.',
        });
      await tx.tutorPayoutVoid.create({
        data: { orgId, payoutId, reason, voidedByAccountId: actorId },
      });
      await recordBillingAudit(tx, {
        orgId,
        actorKind: 'staff',
        actorId,
        action: 'tutor_payout_voided',
        targetId: payoutId,
        reason,
        requestSource: SOURCE,
        beforeValues: {
          tutorProfileId: payout.tutorProfileId,
          currency: payout.currency,
          amountMinor: Number(payout.amountMinor),
        },
        afterValues: { voided: true },
      });
      const replacement = input.replacement
        ? await this.writePayout(
            tx,
            orgId,
            actorId,
            { ...input.replacement, tutorProfileId: payout.tutorProfileId },
            payoutId,
          )
        : null;
      return {
        id: payoutId,
        voided: true as const,
        replacementId: replacement?.id ?? null,
      };
    });
  }

  private async writePayout(
    tx: Prisma.TransactionClient,
    orgId: string,
    actorId: string,
    input: RecordTutorPayoutPayload,
    replacesPayoutId: string | null,
  ) {
    {
      const payout = await tx.tutorPayout.create({
        data: {
          orgId,
          tutorProfileId: input.tutorProfileId,
          currency: input.currency,
          amountMinor: BigInt(input.amountMinor),
          paidOn: new Date(`${input.paidOn}T00:00:00.000Z`),
          method: input.method,
          reference: input.reference?.trim() || null,
          periodMonth: input.periodMonth
            ? new Date(`${input.periodMonth}-01T00:00:00.000Z`)
            : null,
          note: input.note?.trim() || null,
          recordedByAccountId: actorId,
          replacesPayoutId,
        },
        select: { id: true },
      });
      await recordBillingAudit(tx, {
        orgId,
        actorKind: 'staff',
        actorId,
        action: replacesPayoutId ? 'tutor_payout_corrected' : 'tutor_payout_recorded',
        targetId: payout.id,
        reason:
          input.note?.trim() ||
          (replacesPayoutId ? 'Corrected tutor payout' : 'Tutor payout recorded'),
        requestSource: SOURCE,
        beforeValues: {},
        afterValues: {
          tutorProfileId: input.tutorProfileId,
          currency: input.currency,
          amountMinor: input.amountMinor,
          paidOn: input.paidOn,
          method: input.method,
          reference: input.reference ?? null,
          periodMonth: input.periodMonth ?? null,
          replacesPayoutId,
        },
      });
      await enqueueTutorPayoutNotice(tx, {
        orgId,
        payoutId: payout.id,
        tutorProfileId: input.tutorProfileId,
        amountMinor: input.amountMinor,
        currency: input.currency,
        paidOn: input.paidOn,
        periodMonth: input.periodMonth,
        corrected: Boolean(replacesPayoutId),
      });
      return { id: payout.id };
    }
  }

  private async requireEducatorProfile(orgId: string, profileId: string) {
    const [row] = await this.prisma.$queryRaw<Array<{ id: string }>>`
      select profile.id from public.profiles profile
        join public.educator_profiles tutor on tutor.org_id = profile.org_id and tutor.profile_id = profile.id
       where profile.org_id = ${orgId}::uuid and profile.id = ${profileId}::uuid
         and profile.kind = 'educator' and profile.deleted_at is null and tutor.deleted_at is null
    `;
    if (!row) throw new BadRequestException('Tutor not found in this organization');
  }

  // --------------------------------------------------------------- cover-ups

  async listCoverUps(
    authUserId: string,
    orgId: string,
    status?: string,
    now = new Date(),
  ): Promise<StaffCoverUpsVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    const { today } = await this.today(orgId, now);
    const open = !status || status === 'open';
    const rows = await this.prisma.$queryRaw<
      Array<
        Omit<
          StaffCoverUpVM,
          | 'owedPayMinor'
          | 'familyShareMinor'
          | 'coveringPayMinor'
          | 'startAt'
          | 'scheduledFor'
          | 'overdue'
        > & {
          occurrenceKey: Date;
          scheduledFor: Date | null;
          owedPayMinor: bigint;
          familyShareMinor: bigint;
          coveringPayMinor: bigint | null;
          coveringPayLocalMinor: bigint | null;
        }
      >
    >`
      select cover.id, cover.enrollment_id as "enrollmentId", cover.occurrence_key as "occurrenceKey",
             (select coalesce(nullif(p.display_name, ''), p.first_name) from public.profiles p
               where p.id = enrollment.learner_profile_id) as "learnerName",
             cover.original_tutor_profile_id as "originalTutorProfileId",
             (select coalesce(nullif(p.display_name, ''), p.first_name) from public.profiles p
               where p.id = cover.original_tutor_profile_id) as "originalTutorName",
             cover.covering_tutor_profile_id as "coveringTutorProfileId",
             (select coalesce(nullif(p.display_name, ''), p.first_name) from public.profiles p
               where p.id = cover.covering_tutor_profile_id) as "coveringTutorName",
             cover.currency, cover.missing_minutes as "missingMinutes",
             cover.owed_pay_minor as "owedPayMinor", cover.family_share_minor as "familyShareMinor",
             cover.covering_pay_minor as "coveringPayMinor",
             cover.covering_pay_currency as "coveringPayCurrency",
             cover.covering_pay_local_minor as "coveringPayLocalMinor",
             to_char(cover.deadline, 'YYYY-MM-DD') as deadline, cover.status,
             cover.scheduled_for as "scheduledFor"
        from public.lesson_cover_ups cover
        join public.tutoring_enrollments enrollment
          on enrollment.org_id = cover.org_id and enrollment.id = cover.enrollment_id
       where cover.org_id = ${orgId}::uuid
         and (${open} and cover.status in ('owed', 'scheduled')
              or (not ${open} and cover.status = ${status ?? 'owed'}))
       order by cover.deadline, cover.id
       limit 500
    `;
    return {
      coverUps: rows.map(({ occurrenceKey, ...row }) => ({
        ...row,
        startAt: occurrenceKey.toISOString(),
        owedPayMinor: Number(row.owedPayMinor),
        familyShareMinor: Number(row.familyShareMinor),
        coveringPayMinor:
          row.coveringPayMinor === null ? null : Number(row.coveringPayMinor),
        coveringPayLocalMinor:
          row.coveringPayLocalMinor === null ? null : Number(row.coveringPayLocalMinor),
        scheduledFor: row.scheduledFor?.toISOString() ?? null,
        overdue:
          (row.status === 'owed' || row.status === 'scheduled') && row.deadline < today,
      })),
    };
  }

  /**
   * Staff move a cover-up on (TASK-030): schedule it (a covering tutor, a time,
   * or a later deadline), confirm it was taught, which makes the missing
   * minutes' pay earned, or return the missing minutes' share of the price to
   * the family as credit when it will not happen. Each step is audited.
   */
  async resolveCoverUp(
    authUserId: string,
    orgId: string,
    coverUpId: string,
    input: ResolveCoverUpPayload,
    now = new Date(),
  ) {
    const actorId = await requireBillingStaff(authUserId, orgId, 'billing.close');
    if (input.coveringTutorProfileId)
      await this.requireEducatorProfile(orgId, input.coveringTutorProfileId);
    if (input.deadline) requireDate(input.deadline, 'deadline');
    const scheduledFor = input.scheduledFor ? new Date(input.scheduledFor) : null;
    if (scheduledFor && Number.isNaN(scheduledFor.getTime()))
      throw new BadRequestException('Invalid cover-up time');
    const { today } = await this.today(orgId, now);

    return this.prisma.$transaction(async (tx) => {
      const [cover] = await tx.$queryRaw<
        Array<{
          id: string;
          status: string;
          originalTutorProfileId: string;
          coveringTutorProfileId: string;
          missingMinutes: number;
          owedPayMinor: bigint;
          familyShareMinor: bigint;
          currency: string;
          billingAccountId: string;
          enrollmentId: string;
          occurrenceKey: Date;
          learnerProfileId: string;
          classroomId: string | null;
          subjectId: string;
          gradeId: string | null;
          billingDate: string;
          baseMinutes: number | null;
          scheduledMinutes: number;
          chargeMinutes: number;
          payCurrency: string | null;
          tutorPayLocalMinor: bigint | null;
          deadline: string;
        }>
      >`
        select cover.id, cover.status,
               cover.original_tutor_profile_id as "originalTutorProfileId",
               cover.covering_tutor_profile_id as "coveringTutorProfileId",
               cover.missing_minutes as "missingMinutes", cover.owed_pay_minor as "owedPayMinor",
               cover.family_share_minor as "familyShareMinor", cover.currency,
               charge.billing_account_id as "billingAccountId",
               cover.enrollment_id as "enrollmentId", cover.occurrence_key as "occurrenceKey",
               charge.learner_profile_id as "learnerProfileId", charge.classroom_id as "classroomId",
               enrollment.subject_id as "subjectId",
               enrollment.grade_id as "gradeId",
               (enrollment.policy_snapshot ->> 'baseMinutes')::int as "baseMinutes",
               to_char(charge.billing_date, 'YYYY-MM-DD') as "billingDate",
               charge.scheduled_minutes as "scheduledMinutes",
               charge.charge_minutes as "chargeMinutes",
               charge.tutor_pay_currency as "payCurrency",
               charge.tutor_pay_local_minor as "tutorPayLocalMinor",
               to_char(cover.deadline, 'YYYY-MM-DD') as deadline
          from public.lesson_cover_ups cover
          join public.lesson_charges charge
            on charge.org_id = cover.org_id and charge.id = cover.original_lesson_charge_id
          join public.tutoring_enrollments enrollment
            on enrollment.org_id = cover.org_id and enrollment.id = cover.enrollment_id
         where cover.org_id = ${orgId}::uuid and cover.id = ${coverUpId}::uuid
           for update of cover
      `;
      if (!cover) throw new NotFoundException('Cover-up not found');
      if (cover.status !== 'owed' && cover.status !== 'scheduled')
        throw new ConflictException(`This cover-up is already ${cover.status}`);
      const covering = input.coveringTutorProfileId ?? cover.coveringTutorProfileId;
      const before = {
        status: cover.status,
        coveringTutorProfileId: cover.coveringTutorProfileId,
        deadline: cover.deadline,
      };
      let after: Prisma.InputJsonObject;

      if (input.action === 'schedule') {
        await tx.lessonCoverUp.update({
          where: { id: cover.id },
          data: {
            status: 'scheduled',
            coveringTutorProfileId: covering,
            scheduledFor: scheduledFor ?? undefined,
            deadline: input.deadline
              ? new Date(`${input.deadline}T00:00:00.000Z`)
              : undefined,
            resolvedByAccountId: actorId,
            resolutionNote: input.reason.trim(),
            updatedAt: now,
          },
        });
        after = {
          status: 'scheduled',
          coveringTutorProfileId: covering,
          scheduledFor: scheduledFor?.toISOString() ?? null,
          deadline: input.deadline ?? cover.deadline,
        };
      } else if (input.action === 'confirm') {
        let coveringPay = Number(cover.owedPayMinor);
        // The covering tutor's pay in their own currency, when that isn't the billing currency (ADR-026).
        let local: { currency: string; payMinor: number } | null =
          cover.payCurrency && cover.tutorPayLocalMinor !== null
            ? {
                currency: cover.payCurrency,
                payMinor: coverUpAmounts({
                  tutorPayMinor: Number(cover.tutorPayLocalMinor),
                  familyPriceMinor: 0,
                  chargeMinutes: cover.chargeMinutes,
                  missingMinutes: cover.missingMinutes,
                }).owedPayMinor,
              }
            : null;
        if (covering !== cover.originalTutorProfileId) {
          // Another tutor earns the missing minutes at their own rate (REQ-019);
          // the academy margin absorbs any difference.
          const baseMinutes = cover.baseMinutes ?? cover.scheduledMinutes;
          // ADR-035: a family currency reads academy settings and its locked rate.
          const familyPricing = await familyPricingForBooked(tx, {
            orgId,
            currency: cover.currency,
            lessonDates: [today],
            now,
            lock: true,
          });
          const quotes = await readEffectiveLessonQuotes(
            tx.tutoringPricingSetting,
            {
              orgId,
              ...familyPricing,
              subjectId: cover.subjectId,
              gradeId: cover.gradeId,
              qualifiedTutorProfileId: covering,
              quotedAt: now,
              baseMinutes,
              lessonMinutes: baseMinutes,
              pay: await readTutorPay(tx, {
                orgId,
                tutorProfileId: covering,
                billingCurrency: cover.currency,
                academyCurrency: familyPricing.academy?.currency,
                lessonDates: [today],
                now,
                lock: true,
              }),
            },
            [today],
          );
          const quote = quotes.get(today);
          if (!quote)
            throw new BadRequestException('No rate on file for the covering tutor');
          coveringPay = coveringPayOf(
            quote.snapshot.tutorRateMinor,
            baseMinutes,
            cover.missingMinutes,
          );
          // ADR-042: in a group class this is one student's part of the lesson.
          const { share } = await studentPricingOn(tx, {
            orgId,
            classroomId: cover.classroomId,
            enrollmentId: cover.enrollmentId,
            learnerProfileId: cover.learnerProfileId,
            billingDate: cover.billingDate,
          });
          if (share) coveringPay = Number(shareOfClassPay(BigInt(coveringPay), share));
          // A covering tutor paid in another currency is stored at the month's rate (ADR-026).
          const fx = quote.snapshot.payFx;
          local = fx ? { currency: fx.payCurrency, payMinor: coveringPay } : null;
          if (fx)
            coveringPay = payToBillingMinor(
              coveringPay,
              fx.payCurrency,
              fx.billingCurrency,
              fx.rate,
            );
        }
        await tx.lessonCoverUp.update({
          where: { id: cover.id },
          data: {
            status: 'confirmed',
            coveringTutorProfileId: covering,
            coveringPayMinor: BigInt(coveringPay),
            coveringPayCurrency: local?.currency ?? null,
            coveringPayLocalMinor: local ? BigInt(local.payMinor) : null,
            confirmedAt: now,
            resolvedByAccountId: actorId,
            resolutionNote: input.reason.trim(),
            updatedAt: now,
          },
        });
        after = {
          status: 'confirmed',
          coveringTutorProfileId: covering,
          coveringPayMinor: coveringPay,
          ...(local
            ? {
                coveringPayCurrency: local.currency,
                coveringPayLocalMinor: local.payMinor,
              }
            : {}),
        };
      } else {
        const amount = Number(cover.familyShareMinor);
        if (amount > 0)
          await postLedgerOperation(tx, {
            orgId,
            billingAccountId: cover.billingAccountId,
            operationKey: `cover-up:${cover.id}:credit`,
            operation: { type: 'staff_adjustment', credit: 'paid', deltaMinor: amount },
            actor: { kind: 'staff', id: actorId },
            reason: `Cover-up not delivered: ${input.reason.trim()}`,
            requestSource: SOURCE,
          });
        await tx.lessonCoverUp.update({
          where: { id: cover.id },
          data: {
            status: 'credited',
            resolvedByAccountId: actorId,
            resolutionNote: input.reason.trim(),
            updatedAt: now,
          },
        });
        after = { status: 'credited', creditedMinor: amount };
      }
      await recordBillingAudit(tx, {
        orgId,
        actorKind: 'staff',
        actorId,
        action: `cover_up_${input.action === 'credit' ? 'credited' : input.action === 'confirm' ? 'confirmed' : 'scheduled'}`,
        targetId: cover.id,
        reason: input.reason.trim(),
        requestSource: SOURCE,
        beforeValues: before,
        afterValues: after,
      });
      return { id: cover.id, ...after };
    });
  }

  // ------------------------------------------------------------- pay timing

  async listPayTimingOverrides(
    authUserId: string,
    orgId: string,
  ): Promise<{ overrides: TutorPayTimingOverrideVM[] }> {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    const rows = await this.prisma.$queryRaw<
      Array<Omit<TutorPayTimingOverrideVM, 'createdAt' | 'scope'> & { createdAt: Date }>
    >`
      select item.id, item.tutor_profile_id as "tutorProfileId", item.classroom_id as "classroomId",
             coalesce(
               (select coalesce(nullif(p.display_name, ''), p.first_name) from public.profiles p
                 where p.id = item.tutor_profile_id),
               (select room.title from public.learning_spaces room where room.id = item.classroom_id)
             ) as name,
             item.pay_timing as "payTiming", to_char(item.effective_from, 'YYYY-MM-DD') as "effectiveFrom",
             item.reason, item.created_at as "createdAt"
        from public.tutor_pay_timing_overrides item
       where item.org_id = ${orgId}::uuid
       order by item.effective_from desc, item.created_at desc
       limit 500
    `;
    return {
      overrides: rows.map((row) => ({
        ...row,
        scope: row.classroomId ? 'classroom' : 'tutor',
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  /** A tutor or classroom pay timing from a date; the most specific one wins (ALT-016). */
  async publishPayTimingOverride(
    authUserId: string,
    orgId: string,
    input: PublishPayTimingOverridePayload,
  ) {
    const actorId = await requireBillingStaff(authUserId, orgId, 'billing.close');
    requireDate(input.effectiveFrom, 'effective date');
    const tutorProfileId = input.scope === 'tutor' ? input.tutorProfileId : undefined;
    const classroomId = input.scope === 'classroom' ? input.classroomId : undefined;
    if (!tutorProfileId && !classroomId)
      throw new BadRequestException('Choose a tutor or a classroom');
    if (tutorProfileId) await this.requireEducatorProfile(orgId, tutorProfileId);
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.tutorPayTimingOverride.create({
        data: {
          orgId,
          tutorProfileId: tutorProfileId ?? null,
          classroomId: classroomId ?? null,
          payTiming: input.payTiming,
          effectiveFrom: new Date(`${input.effectiveFrom}T00:00:00.000Z`),
          reason: input.reason.trim(),
          createdByAccountId: actorId,
        },
        select: { id: true },
      });
      await recordBillingAudit(tx, {
        orgId,
        actorKind: 'staff',
        actorId,
        action: 'tutor_pay_timing_published',
        targetId: row.id,
        reason: input.reason.trim(),
        requestSource: SOURCE,
        beforeValues: {},
        afterValues: {
          tutorProfileId: tutorProfileId ?? null,
          classroomId: classroomId ?? null,
          payTiming: input.payTiming,
          effectiveFrom: input.effectiveFrom,
        },
      });
      return { id: row.id };
    });
  }
}
