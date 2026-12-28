import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { familyPricingVersions } from '@iconicedu/shared-types';
import {
  assertFamilyPricingCurrency,
  defaultRoundingStepMinor,
  readFamilyCurrencySettings,
} from './family-currency';
import type {
  ClassroomBillingAuditEventVM,
  ClassroomBillingEnrollmentVM,
  ClassroomBillingVM,
  FamilyPriceVersionsVM,
  FamilyPricingRuleVersionsVM,
  PublishClassroomPricesPayload,
  PublishFamilyPricingRulePayload,
  RateChangeMovedVM,
  PendingTutorRateVM,
  PayFxRateVM,
  PublishPayFxRatePayload,
  SetTutorPayCurrencyPayload,
  TutorHourlyPriceVM,
  TutorClassroomRateVM,
  TutorPricingWithBoundsVM,
  TutorRateBoundsVM,
  TutorOwnRatePreviewVM,
  TutorRateApprovalPreviewVM,
  TutorRateVersionVM,
  TutorSubjectRateVM,
} from '@iconicedu/shared-types';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { loadOrgAccess } from '@iconicedu/api/lib/auth/org-access';
import { requireBillingStaff, type BillingPermission } from './require-billing-staff';
import {
  approveTutorRateWithAudit,
  declineTutorRateWithAudit,
  PENDING_TUTOR_RATE,
} from './tutor-rate-approval';
import { notifyTutorRateSubmitted } from './tutor-rate-notices';
import {
  assertRateChangeCanMove,
  movedStart,
  notifyClassroomRateChange,
  readClassroomRateChange,
  type ClassroomRateCandidate,
} from './classroom-rate-change';
import { listScheduledOccurrences, type OccurrenceLister } from './lesson-charge.reader';
import { getLocalDate, isCurrencyCode } from '@iconicedu/utils';
import {
  assertTutorRateWithinBounds,
  readClassroomSubjectId,
  TAUGHT_SUBJECT_SQL,
} from './tutor-rate-bounds';
import { parsePricingDate, readEffectiveLessonQuotes } from './tutoring-pricing-reader';
import { subjectKeySql } from '@iconicedu/api/lib/subjects/subject-key-sql';
import { assertPayCurrencyChangeAllowed } from './tutor-pay-currency-guard';
import { readLatestPayRequest } from './tutor-pay-requests.service';
import {
  cachedFxLookup,
  monthOf,
  monthRateInForce,
  payCurrencyFor,
  rateString,
  readTutorPay,
} from './tutor-pay-fx';
import {
  BILLING_ACTION_PREFIX,
  recordBillingAudit,
  toBillingAuditRow,
} from '@iconicedu/api/modules/audit/billing-audit';
import { readClassShares } from './class-pay-share';
import type { buildEffectiveLessonQuote } from './effective-lesson-quote';

interface PricingAmountSubmission {
  currency: string;
  effectiveFrom: string;
  amount: number;
  reason: string;
}

interface TutorRateSubmission extends PricingAmountSubmission {
  subjectId: string;
  tutorProfileId: string;
}

export interface TutorBookingTermsSubmission {
  subjectId: string;
  effectiveFrom: string;
  paymentOption: 'lesson_credit' | 'pay_after';
  introductoryOffer: 'none' | 'first_recurring_lesson_free' | 'first_week_free';
  reason: string;
}

export type TutorClassroomRateSubmission = PricingAmountSubmission;

/** The classroom's tutor today: the latest tutor change in effect, else the enrolled tutor. */
const CURRENT_TUTOR_SQL = Prisma.sql`coalesce((
  select change.tutor_profile_id from public.tutoring_enrollment_changes change
   where change.org_id = enrollment.org_id and change.enrollment_id = enrollment.id
     and change.kind = 'tutor' and change.tutor_profile_id is not null
     and change.effective_from <= current_date
   order by change.effective_from desc, change.created_at desc
   limit 1
), enrollment.tutor_profile_id)`;

/**
 * The active classrooms a tutor teaches now, one row each, with the learners and
 * the subject to show. A classroom in billing follows its enrollment (the latest
 * tutor change in effect, else the enrolled tutor). A classroom not yet in
 * billing (awaiting activation) follows its participants, as activation does,
 * so a rate set before activation is used in its projection and after it.
 */
function taughtClassroomsSql(orgId: string, tutorProfileId: string) {
  return Prisma.sql`
    select space.id as classroom_id, space.org_id, space.title,
           string_agg(distinct learner.display_name, ', ' order by learner.display_name) as learner_name,
           max(enrollment.subject_id::text)::uuid as subject_id,
           max(${TAUGHT_SUBJECT_SQL}::text)::uuid as taught_subject_id, true as in_billing
      from public.tutoring_enrollments enrollment
      join public.learning_spaces space
        on space.org_id = enrollment.org_id and space.id = enrollment.classroom_id
      join public.profiles learner
        on learner.org_id = enrollment.org_id and learner.id = enrollment.learner_profile_id
     where enrollment.org_id = ${orgId}::uuid and enrollment.status = 'active'
       and space.status = 'active'
       and space.deleted_at is null and space.archived_at is null
       and ${CURRENT_TUTOR_SQL} = ${tutorProfileId}::uuid
     group by space.id, space.org_id, space.title
    union all
    select space.id, space.org_id, space.title,
           (select string_agg(child.display_name, ', ' order by child.display_name)
              from public.learning_space_participants member
              join public.profiles child
                on child.org_id = member.org_id and child.id = member.profile_id
               and child.kind = 'child' and child.deleted_at is null
             where member.org_id = space.org_id and member.learning_space_id = space.id
               and member.deleted_at is null),
           catalog.id, catalog.id, false
      from public.learning_spaces space
      join public.learning_space_participants me
        on me.org_id = space.org_id and me.learning_space_id = space.id
       and me.profile_id = ${tutorProfileId}::uuid and me.deleted_at is null
      left join public.org_subject_catalog catalog
        on catalog.org_id = space.org_id and catalog.deleted_at is null
       and catalog.subject_key = ${subjectKeySql('space.subject')}
     where space.org_id = ${orgId}::uuid
       and space.status = 'active'
       and space.deleted_at is null and space.archived_at is null
       and not exists (
         select 1 from public.tutoring_enrollments enrollment
          where enrollment.org_id = space.org_id and enrollment.classroom_id = space.id
       )
  `;
}

/** The tutor's latest rate in one scope, when staff declined it. */
function declinedRateSql(scope: Prisma.Sql) {
  return Prisma.sql`
    select jsonb_build_object('amountMinor', latest.amount, 'reason', latest.decline_reason,
             'effectiveFrom', to_char(latest.effective_from, 'YYYY-MM-DD')) as rate
      from (select amount, decline_reason, declined_at, effective_from
              from public.tutoring_pricing_settings
             where ${scope}
             order by created_at desc, id limit 1) latest
     where latest.declined_at is not null`;
}

export interface PricingDefaultSubmission extends PricingAmountSubmission {
  kind:
    | 'organization_rate'
    | 'subject_rate'
    | 'subject_margin'
    | 'organization_margin'
    | 'subject_family_price'
    | 'organization_family_price';
  subjectId?: string;
  marginUnit?: 'fixed' | 'percentage';
}

/** A fixed rate of 0 would read as a removed override; `none` carries no amount. */
function assertFamilyPricingAmount(input: PublishFamilyPricingRulePayload) {
  if (input.method === 'fixed_rate' && input.amount === 0)
    throw new BadRequestException('A fixed rate must be more than 0');
  if (input.method === 'none' && input.amount !== 0)
    throw new BadRequestException('Removing an override takes no amount');
}

/** The most recent pricing changes shown on a classroom's billing tab. */
const CLASSROOM_HISTORY_LIMIT = 50;

interface ClassroomBillingRow {
  priceable: boolean;
  isGroup: boolean;
  tutorProfileId: string | null;
  tutorName: string | null;
}

interface ClassroomStudentRow {
  learnerProfileId: string;
  learnerName: string | null;
  enrollmentId: string | null;
  enrollmentStatus: string | null;
  familyId: string | null;
  familyName: string | null;
  subject: string | null;
  subjectId: string | null;
  billingCurrency: string | null;
  baseMinutes: number | null;
  paymentOption: string | null;
  billingStartDate: string | null;
}

/** The price in force on a date and the next one. Rows are oldest first; the last saved wins a date. */
function priceVersions(
  rows: ReadonlyArray<{ amount: number; effectiveFrom: Date }>,
  asOf: string,
): FamilyPriceVersionsVM {
  const versions = rows.map((row) => ({
    amountMinor: row.amount,
    effectiveFrom: row.effectiveFrom.toISOString().slice(0, 10),
  }));
  const next = versions.find((row) => row.effectiveFrom > asOf)?.effectiveFrom;
  return {
    current: versions.filter((row) => row.effectiveFrom <= asOf).at(-1) ?? null,
    upcoming: versions.filter((row) => row.effectiveFrom === next).at(-1) ?? null,
  };
}

/** An hour's quote, as staff see it: the family price, the tutor's pay and what's left. */
function hourlyPriceOf(
  quote: ReturnType<typeof buildEffectiveLessonQuote> | undefined,
): TutorHourlyPriceVM | null {
  if (!quote) return null;
  const { tutorPayMinor, marginMinor, marginSource, payFx, tutorPayLocalMinor } =
    quote.snapshot;
  return {
    familyMinor: tutorPayMinor + marginMinor,
    tutorPayMinor,
    marginMinor,
    source: marginSource as TutorHourlyPriceVM['source'],
    ...(payFx
      ? {
          payCurrency: payFx.payCurrency,
          tutorPayLocalMinor,
          rate: payFx.rate,
          rateEstimated: !payFx.rateId,
        }
      : {}),
  };
}

function requirePricingDate(date: string) {
  try {
    return parsePricingDate(date);
  } catch {
    throw new BadRequestException('Invalid pricing effective date');
  }
}

function rethrowPricingConflict(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    throw new ConflictException(
      'A pricing setting already exists for this effective date',
    );
  }
  throw error;
}

/** A tutor-level family price or margin, as `publishTutorFamilyPricing` stores it (ADR-035). */
type TutorPricingInput = Omit<PublishFamilyPricingRulePayload, 'method'>;

@Injectable()
export class BillingPricingService {
  /** Test seam for the schedule builder. */
  listOccurrences: OccurrenceLister = listScheduledOccurrences;

  constructor(private readonly prisma: PrismaService) {}

  private requireBillingStaff(
    authUserId: string,
    orgId: string,
    permission: BillingPermission,
  ) {
    return requireBillingStaff(authUserId, orgId, permission);
  }

  async listPending(authUserId: string, orgId: string): Promise<PendingTutorRateVM[]> {
    await this.requireBillingStaff(authUserId, orgId, 'billing.view');
    const rows = await this.prisma.tutoringPricingSetting.findMany({
      where: {
        orgId,
        ...PENDING_TUTOR_RATE,
      },
      select: {
        id: true,
        subjectId: true,
        tutorProfileId: true,
        classroomId: true,
        currency: true,
        effectiveFrom: true,
        amount: true,
        createdAt: true,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 100,
    });
    if (!rows.length) return [];
    // Names staff need to decide; both reads stay inside this tenant.
    const names = await this.prisma.$queryRaw<
      Array<{ kind: 'subject' | 'tutor' | 'classroom'; id: string; name: string }>
    >`
      select 'subject' as kind, id::text as id, subject as name
        from public.org_subject_catalog
       where org_id = ${orgId}::uuid
         and id = any(${rows.flatMap((row) => (row.subjectId ? [row.subjectId] : []))}::uuid[])
      union all
      select 'tutor', id::text, display_name
        from public.profiles
       where org_id = ${orgId}::uuid
         and id = any(${rows.flatMap((row) => (row.tutorProfileId ? [row.tutorProfileId] : []))}::uuid[])
      union all
      select 'classroom', id::text, title
        from public.learning_spaces
       where org_id = ${orgId}::uuid
         and id = any(${rows.flatMap((row) => (row.classroomId ? [row.classroomId] : []))}::uuid[])
    `;
    const nameOf = (kind: 'subject' | 'tutor' | 'classroom', id: string | null) =>
      (id && names.find((name) => name.kind === kind && name.id === id)?.name) ?? null;
    return rows.map((row) => ({
      id: row.id,
      subjectId: row.subjectId,
      subject: nameOf('subject', row.subjectId),
      tutorProfileId: row.tutorProfileId,
      tutorDisplayName: nameOf('tutor', row.tutorProfileId),
      classroomId: row.classroomId ?? null,
      classroom: nameOf('classroom', row.classroomId),
      currency: row.currency,
      effectiveFrom: row.effectiveFrom.toISOString().slice(0, 10),
      amountMinor: row.amount,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async approve(authUserId: string, orgId: string, settingId: string, reason: string) {
    const staffActorId = await this.requireBillingStaff(
      authUserId,
      orgId,
      'billing.close',
    );
    try {
      return await approveTutorRateWithAudit(this.prisma, {
        orgId,
        settingId,
        staffActorId,
        reason,
        requestSource: 'billing-api',
        approvedAt: new Date(),
      });
    } catch (error) {
      rethrowPricingConflict(error);
    }
  }

  /** Refuses a tutor's rate; nothing changes for lessons, and the tutor sees the reason. */
  async decline(authUserId: string, orgId: string, settingId: string, reason: string) {
    const staffActorId = await this.requireBillingStaff(
      authUserId,
      orgId,
      'billing.close',
    );
    return declineTutorRateWithAudit(this.prisma, {
      orgId,
      settingId,
      staffActorId,
      reason,
      requestSource: 'billing-api',
      declinedAt: new Date(),
    });
  }

  /**
   * What approving a tutor's classroom rate would do (#369): the enrolled
   * family's price, the tutor's pay and the margin before and after, when it
   * would start, and the first lesson at the new price.
   */
  async previewApproval(
    authUserId: string,
    orgId: string,
    settingId: string,
  ): Promise<TutorRateApprovalPreviewVM> {
    await this.requireBillingStaff(authUserId, orgId, 'billing.view');
    const pending = await this.prisma.tutoringPricingSetting.findFirst({
      where: {
        id: settingId,
        orgId,
        ...PENDING_TUTOR_RATE,
      },
    });
    if (!pending) throw new NotFoundException('No rate is waiting for approval');
    const requestedFrom = pending.effectiveFrom.toISOString().slice(0, 10);
    const base = { currency: pending.currency, requestedFrom };
    // A subject rate only prices new bookings, so no enrolled family is affected.
    if (pending.kind !== 'tutor_classroom_rate' || !pending.classroomId)
      return { ...base, change: null };
    const preview = await this.previewClassroomRate({
      id: pending.id,
      orgId,
      kind: pending.kind,
      classroomId: pending.classroomId,
      tutorProfileId: pending.tutorProfileId,
      currency: pending.currency,
      amount: pending.amount,
      effectiveFrom: requestedFrom,
    });
    if (!preview) return { ...base, change: null };
    const { change, firstLessonAt } = preview;
    return {
      ...base,
      change: {
        effectiveFrom: change.effectiveFrom,
        noticeDays: change.noticeDays,
        before: change.before,
        after: change.after,
        firstLessonAt,
        billingTimezone: change.billingTimezone,
        blockedBy: change.blockedBy,
      },
    };
  }

  /** What a classroom rate would change, with the first lesson it prices (#369). */
  private async previewClassroomRate(candidate: ClassroomRateCandidate) {
    const now = new Date();
    const change = await readClassroomRateChange(this.prisma, candidate, now);
    if (!change) return null;
    const startsOn =
      change.effectiveFrom > change.billingStartDate
        ? change.effectiveFrom
        : change.billingStartDate;
    // A day early covers timezones ahead of UTC; the local date decides below.
    const from = new Date(
      Math.max(parsePricingDate(startsOn).getTime() - 86_400_000, now.getTime()),
    );
    const lessons = await this.listOccurrences(
      candidate.orgId,
      change.scheduleIds,
      from,
      new Date(from.getTime() + 60 * 86_400_000),
    );
    const first = lessons
      .filter(
        (lesson) =>
          !change.lockedStarts.has(lesson.occurrenceKey.getTime()) &&
          (getLocalDate(lesson.startAt.toISOString(), change.billingTimezone) ?? '') >=
            startsOn,
      )
      .sort((a, b) => a.startAt.getTime() - b.startAt.getTime())[0];
    return { change, firstLessonAt: first?.startAt.toISOString() ?? null };
  }

  async submit(authUserId: string, orgId: string, input: TutorRateSubmission) {
    const actorId = await this.requireBillingStaff(authUserId, orgId, 'billing.settings');
    return this.submitRate(orgId, input, { id: actorId, kind: 'staff' });
  }

  async submitAsTutor(
    authUserId: string,
    orgId: string,
    input: Omit<TutorRateSubmission, 'tutorProfileId'>,
  ) {
    const tutor = await this.requireTutor(authUserId, orgId);
    return this.submitRate(
      orgId,
      { ...input, tutorProfileId: tutor.id },
      { id: tutor.account_id, kind: 'tutor' },
    );
  }

  async listOwnRates(
    authUserId: string,
    orgId: string,
    requestedCurrency: string | undefined,
    asOf: string,
  ): Promise<TutorPricingWithBoundsVM> {
    const tutor = await this.requireTutor(authUserId, orgId);
    return {
      ...(await this.readTutorPricing(orgId, tutor.id, requestedCurrency, asOf)),
      // ADR-026 step 2c: the tutor sees where their pay request stands.
      payRequest: await readLatestPayRequest(this.prisma, orgId, tutor.id),
    };
  }

  /**
   * ADR-040 §3: family prices go only to staff who set prices: `billing.settings` from
   * their role (a team never gives it) and a staff profile. A tutor who holds a role or a
   * team with billing access still gets their rates without them.
   */
  async seesFamilyPrices(authUserId: string, orgId: string): Promise<boolean> {
    const access = await loadOrgAccess(authUserId, orgId);
    if (!access.permissions.includes('billing.settings')) return false;
    const staff = await this.prisma.$queryRaw<Array<{ id: string }>>`
      select id from public.profiles
       where org_id = ${orgId}::uuid and account_id = ${access.accountId}::uuid
         and kind = 'staff' and deleted_at is null
       limit 1
    `;
    return staff.length > 0;
  }

  /**
   * Billing staff: one tutor's subject and classroom rates, as the tutor sees them, with
   * the family prices only for staff who set prices (ADR-040 §3).
   */
  async listTutorRates(
    authUserId: string,
    orgId: string,
    tutorProfileId: string,
    requestedCurrency: string | undefined,
    asOf: string,
  ): Promise<TutorPricingWithBoundsVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.view', { tutorProfileId });
    const tutor = await this.prisma.$queryRaw<Array<{ id: string }>>`
      select profile_id as id from public.educator_profiles
       where org_id = ${orgId}::uuid and profile_id = ${tutorProfileId}::uuid
         and deleted_at is null
    `;
    if (!tutor.length) throw new NotFoundException('Tutor not found');
    const pricing = await this.readTutorPricing(
      orgId,
      tutorProfileId,
      requestedCurrency,
      asOf,
    );
    return {
      ...((await this.seesFamilyPrices(authUserId, orgId))
        ? await this.withFamilyPrices(orgId, tutorProfileId, pricing)
        : pricing),
      upcomingPayCurrency: await this.upcomingPayCurrency(
        orgId,
        tutorProfileId,
        pricing.asOf,
      ),
      payRequest: await readLatestPayRequest(this.prisma, orgId, tutorProfileId),
    };
  }

  /**
   * ADR-026, for staff: the tutor's own family prices, and what one hour with
   * them costs a family booking now in each subject, priced by the same rules
   * as checkout. Tutors are never sent this.
   */
  private async withFamilyPrices(
    orgId: string,
    tutorProfileId: string,
    pricing: TutorPricingWithBoundsVM,
  ): Promise<TutorPricingWithBoundsVM> {
    const { asOf } = pricing;
    // Family prices and the hourly split are in the billing currency.
    const currency = pricing.billingCurrency ?? pricing.currency;
    const date = requirePricingDate(asOf);
    // ADR-035: the tutor's overrides in each enabled family currency too.
    const familyCurrencies = [
      ...(await readFamilyCurrencySettings(this.prisma, orgId, currency)).values(),
    ]
      .filter((setting) => setting.enabled && setting.currency !== currency)
      .map((setting) => setting.currency);
    const allRows = await this.prisma.tutoringPricingSetting.findMany({
      where: {
        orgId,
        currency: familyCurrencies.length
          ? { in: [currency, ...familyCurrencies] }
          : currency,
        tutorProfileId,
        kind: {
          in: [
            'tutor_family_price',
            'tutor_subject_family_price',
            'tutor_margin',
            'tutor_subject_margin',
          ],
        },
        createdAt: { lte: new Date() },
      },
      orderBy: [{ effectiveFrom: 'asc' }, { createdAt: 'asc' }],
      select: {
        currency: true,
        kind: true,
        subjectId: true,
        amount: true,
        marginUnit: true,
        effectiveFrom: true,
      },
    });
    // ADR-035: a tutor level's family price and margin, read as one rule.
    const ruleVersions = (
      subjectId: string | null,
      inCurrency = currency,
    ): FamilyPricingRuleVersionsVM =>
      familyPricingVersions(
        allRows
          .filter((row) => row.currency === inCurrency)
          .filter(
            (row) =>
              row.subjectId === subjectId &&
              (subjectId
                ? row.kind === 'tutor_subject_family_price' ||
                  row.kind === 'tutor_subject_margin'
                : row.kind === 'tutor_family_price' || row.kind === 'tutor_margin'),
          )
          .map((row) => ({
            ...row,
            effectiveFrom: row.effectiveFrom.toISOString().slice(0, 10),
          })),
        asOf,
      );
    const offerings = await this.prisma.tutoringClassOffering.findMany({
      where: { orgId, effectiveFrom: { lte: date } },
      orderBy: { effectiveFrom: 'desc' },
      select: { subjectId: true, baseMinutes: true },
    });
    const now = new Date();
    // ADR-035: the hourly price families see is rounded like any lesson price.
    const roundingStepMinor =
      (await readFamilyCurrencySettings(this.prisma, orgId, currency)).get(currency)
        ?.roundingStepMinor ?? defaultRoundingStepMinor(currency);
    const subjects = await Promise.all(
      pricing.subjects.map(async (subject) => {
        const offering =
          offerings.find((row) => row.subjectId === subject.subjectId) ??
          offerings.find((row) => row.subjectId === null);
        let hourlyPrice: TutorHourlyPriceVM | null = null;
        if (offering) {
          const quote = (
            await readEffectiveLessonQuotes(
              this.prisma.tutoringPricingSetting,
              {
                orgId,
                currency,
                subjectId: subject.subjectId,
                qualifiedTutorProfileId: tutorProfileId,
                quotedAt: now,
                baseMinutes: offering.baseMinutes,
                lessonMinutes: 60,
                roundingStepMinor,
                pay: await readTutorPay(this.prisma, {
                  orgId,
                  tutorProfileId,
                  billingCurrency: currency,
                  lessonDates: [asOf],
                  now,
                }),
              },
              [asOf],
            )
          ).get(asOf);
          hourlyPrice = hourlyPriceOf(quote);
        }
        return {
          ...subject,
          familyPricing: ruleVersions(subject.subjectId),
          hourlyPrice,
        };
      }),
    );
    // A classroom's own family price (one family's agreed price) comes first.
    const classroomIds = pricing.classrooms.map((classroom) => classroom.classroomId);
    const classroomRows = classroomIds.length
      ? await this.prisma.tutoringPricingSetting.findMany({
          where: {
            orgId,
            currency,
            kind: 'classroom_family_price',
            classroomId: { in: classroomIds },
            learnerProfileId: null,
            createdAt: { lte: new Date() },
          },
          orderBy: [{ effectiveFrom: 'asc' }, { createdAt: 'asc' }],
          select: { classroomId: true, amount: true, effectiveFrom: true },
        })
      : [];
    const classroomPrice = (classroomId: string) =>
      priceVersions(
        classroomRows.filter((row) => row.classroomId === classroomId),
        asOf,
      );
    return {
      ...pricing,
      familyPricing: ruleVersions(null),
      ...(familyCurrencies.length
        ? {
            familyPricingInCurrencies: familyCurrencies.map((code) => ({
              currency: code,
              familyPricing: ruleVersions(null, code),
              subjects: subjects.map(({ subjectId }) => ({
                subjectId,
                familyPricing: ruleVersions(subjectId, code),
              })),
            })),
          }
        : {}),
      subjects,
      classrooms: pricing.classrooms.map((classroom) => ({
        ...classroom,
        familyPrice: classroomPrice(classroom.classroomId),
      })),
    };
  }

  /** The pay currency the tutor moves to from a later month, if one is set (ADR-026). */
  private async upcomingPayCurrency(
    orgId: string,
    tutorProfileId: string,
    asOf: string,
  ): Promise<TutorPricingWithBoundsVM['upcomingPayCurrency']> {
    const upcoming = await this.prisma.tutorPayCurrency.findFirst({
      where: { orgId, tutorProfileId, effectiveMonth: { gt: monthOf(asOf) } },
      orderBy: { effectiveMonth: 'asc' },
      select: { currency: true, effectiveMonth: true },
    });
    return upcoming
      ? {
          currency: upcoming.currency,
          effectiveMonth: upcoming.effectiveMonth.toISOString().slice(0, 7),
        }
      : null;
  }

  /**
   * ADR-026 step 2: staff pay a tutor in another currency from the first of a
   * month (this month or later). Their rates are then set in that currency, and
   * families of that tutor must be priced with a family price.
   */
  async setTutorPayCurrency(
    authUserId: string,
    orgId: string,
    tutorProfileId: string,
    input: SetTutorPayCurrencyPayload,
  ) {
    const actorId = await this.requireBillingStaff(authUserId, orgId, 'billing.settings');
    const currency = input.currency.trim().toUpperCase();
    if (!isCurrencyCode(currency)) throw new BadRequestException('Unknown currency');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.effectiveMonth))
      throw new BadRequestException('Month must be YYYY-MM');
    const effectiveMonth = monthOf(`${input.effectiveMonth}-01`);
    if (effectiveMonth < monthOf(new Date().toISOString().slice(0, 10)))
      throw new BadRequestException('A pay currency starts this month or later');
    try {
      return await this.prisma.$transaction(async (tx) => {
        const [tutor] = await tx.$queryRaw<Array<{ id: string }>>`
          select profile_id as id from public.educator_profiles
           where org_id = ${orgId}::uuid and profile_id = ${tutorProfileId}::uuid
             and deleted_at is null
        `;
        if (!tutor) throw new NotFoundException('Tutor not found');
        const billing = await tx.orgBillingSetting.findFirst({
          where: { orgId, effectiveFrom: { lte: effectiveMonth } },
          orderBy: { effectiveFrom: 'desc' },
          select: { currency: true },
        });
        const payCurrencyBefore = await payCurrencyFor(
          tx,
          orgId,
          tutorProfileId,
          effectiveMonth,
          billing?.currency ?? 'USD',
        );
        if (payCurrencyBefore !== currency)
          await assertPayCurrencyChangeAllowed(tx, {
            orgId,
            tutorProfileId,
            effectiveMonth,
            now: new Date(),
          });
        const row = await tx.tutorPayCurrency.create({
          data: {
            orgId,
            tutorProfileId,
            currency,
            effectiveMonth,
            reason: input.reason.trim(),
            createdByAccountId: actorId,
          },
          select: { id: true },
        });
        await recordBillingAudit(tx, {
          orgId,
          actorId,
          actorKind: 'staff',
          action: 'tutor_pay_currency_set',
          targetId: row.id,
          reason: input.reason.trim(),
          requestSource: 'billing-api',
          beforeValues: {},
          afterValues: {
            tutorProfileId,
            currency,
            effectiveMonth: input.effectiveMonth,
          },
        });
        return row;
      });
    } catch (error) {
      rethrowPricingConflict(error);
    }
  }

  /**
   * ADR-026 step 2: each pay currency tutors are paid in during a month, with the
   * month's rate and whether a lesson charge has already used it.
   */
  async listPayFxRates(
    authUserId: string,
    orgId: string,
    month: string,
  ): Promise<PayFxRateVM[]> {
    await this.requireBillingStaff(authUserId, orgId, 'billing.view');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))
      throw new BadRequestException('Month must be YYYY-MM');
    const periodMonth = monthOf(`${month}-01`);
    const billing = await this.prisma.orgBillingSetting.findFirst({
      where: { orgId, effectiveFrom: { lte: periodMonth } },
      orderBy: { effectiveFrom: 'desc' },
      select: { currency: true },
    });
    const billingCurrency = billing?.currency;
    if (!billingCurrency) return [];
    // The pay currency in force this month for each tutor who has one.
    const tutors = await this.prisma.$queryRaw<
      Array<{ currency: string; count: bigint }>
    >`
      select latest.currency, count(*) as count
        from (
          select distinct on (tutor_profile_id) tutor_profile_id, currency
            from public.tutor_pay_currencies
           where org_id = ${orgId}::uuid and effective_month <= ${periodMonth}::date
           order by tutor_profile_id, effective_month desc
        ) latest
       where latest.currency <> ${billingCurrency}
       group by latest.currency
       order by latest.currency
    `;
    const lookup = cachedFxLookup(this.prisma);
    return Promise.all(
      tutors.map(async ({ currency: payCurrency, count }) => {
        const key = { orgId, month: periodMonth, billingCurrency, payCurrency };
        const inForce = await monthRateInForce(this.prisma, key);
        const used = inForce
          ? await this.prisma.lessonCharge.findFirst({
              where: { orgId, payFxRateId: inForce.id },
              select: { id: true },
            })
          : null;
        const today = await lookup(orgId, billingCurrency, payCurrency);
        return {
          payCurrency,
          billingCurrency,
          month,
          rate: inForce ? rateString(inForce.rate.toString()) : null,
          source: (inForce?.source ?? null) as PayFxRateVM['source'],
          locked: Boolean(used),
          todayRate: today ? rateString(today.rate) : null,
          tutorCount: Number(count),
        };
      }),
    );
  }

  /** ADR-026 step 2: staff set a pay month's rate, until a lesson charge uses it. */
  async publishPayFxRate(
    authUserId: string,
    orgId: string,
    input: PublishPayFxRatePayload,
  ) {
    const actorId = await this.requireBillingStaff(authUserId, orgId, 'billing.settings');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.month))
      throw new BadRequestException('Month must be YYYY-MM');
    const periodMonth = monthOf(`${input.month}-01`);
    const payCurrency = input.payCurrency.trim().toUpperCase();
    let rate: string;
    try {
      rate = rateString(input.rate);
    } catch {
      throw new BadRequestException(
        'Rate must be a positive number with at most 10 decimals',
      );
    }
    const billing = await this.prisma.orgBillingSetting.findFirst({
      where: { orgId, effectiveFrom: { lte: periodMonth } },
      orderBy: { effectiveFrom: 'desc' },
      select: { currency: true },
    });
    if (!billing)
      throw new BadRequestException('Billing is not set up for this organization yet');
    if (billing.currency === payCurrency || !isCurrencyCode(payCurrency))
      throw new BadRequestException(
        'Choose a pay currency other than the billing currency',
      );
    try {
      return await this.prisma.$transaction(async (tx) => {
        const row = await tx.tutorPayFxRate.create({
          data: {
            orgId,
            periodMonth,
            billingCurrency: billing.currency,
            payCurrency,
            rate,
            source: 'staff',
            reason: input.reason.trim(),
            createdByAccountId: actorId,
          },
          select: { id: true },
        });
        await recordBillingAudit(tx, {
          orgId,
          actorId,
          actorKind: 'staff',
          action: 'tutor_pay_fx_rate_set',
          targetId: row.id,
          reason: input.reason.trim(),
          requestSource: 'billing-api',
          beforeValues: {},
          afterValues: {
            payCurrency,
            billingCurrency: billing.currency,
            month: input.month,
            rate,
          },
        });
        return row;
      });
    } catch (error) {
      if (error instanceof Error && /already used by lesson charges/.test(error.message))
        throw new ConflictException(
          `The ${payCurrency} rate for ${input.month} is already used by lesson charges and can't change`,
        );
      rethrowPricingConflict(error);
    }
  }

  /**
   * ADR-026: staff set what families pay per hour for a tutor, or a tutor in
   * one subject. It prices new bookings from its date; existing enrollments
   * keep the price they booked at, like any tutor or subject setting (REQ-019).
   * A price below the tutor's pay is allowed: the margin goes negative.
   */
  private async publishTutorFamilyPrice(
    authUserId: string,
    orgId: string,
    tutorProfileId: string,
    input: TutorPricingInput,
  ) {
    return this.publishTutorPricing(authUserId, orgId, tutorProfileId, {
      ...input,
      kind: input.subjectId ? 'tutor_subject_family_price' : 'tutor_family_price',
      marginUnit: null,
      action: 'tutor_family_price_published',
    });
  }

  /**
   * ADR-027: staff set the academy's margin for a tutor, or a tutor in one
   * subject: a fixed amount added to each lesson, or a percentage of the
   * tutor's pay. Like the tutor's family price it prices new bookings from its
   * date, and the newer of the two applies. A family price of 0 ends both.
   */
  private async publishTutorMargin(
    authUserId: string,
    orgId: string,
    tutorProfileId: string,
    input: TutorPricingInput & { marginUnit: 'fixed' | 'percentage' },
  ) {
    return this.publishTutorPricing(authUserId, orgId, tutorProfileId, {
      ...input,
      kind: input.subjectId ? 'tutor_subject_margin' : 'tutor_margin',
      action: 'tutor_margin_published',
    });
  }

  /**
   * ADR-035: staff set a tutor's family pricing rule, for all subjects or one,
   * by method. It is stored as the kind that already prices lessons: a fixed
   * rate as a family price, the others as a margin. `none` removes the
   * override with a family price of 0, so the subject or academy rule applies.
   */
  async publishTutorFamilyPricing(
    authUserId: string,
    orgId: string,
    tutorProfileId: string,
    input: PublishFamilyPricingRulePayload,
  ) {
    const { method, ...rest } = input;
    assertFamilyPricingAmount(input);
    if (method === 'fixed_rate' || method === 'none')
      return this.publishTutorFamilyPrice(authUserId, orgId, tutorProfileId, {
        ...rest,
        amount: method === 'none' ? 0 : input.amount,
      });
    return this.publishTutorMargin(authUserId, orgId, tutorProfileId, {
      ...rest,
      marginUnit: method === 'plus_percent' ? 'percentage' : 'fixed',
    });
  }

  /**
   * ADR-035: the academy's family pricing rule, or one subject's, by method.
   * These levels can't be removed: the academy needs a rule for families to
   * book, and a subject's is replaced by publishing another.
   */
  async publishFamilyPricing(
    authUserId: string,
    orgId: string,
    input: PublishFamilyPricingRulePayload,
  ) {
    const { method, ...rest } = input;
    if (method === 'none')
      throw new BadRequestException('Only a tutor override can be removed');
    assertFamilyPricingAmount(input);
    const subject = !!input.subjectId;
    return this.publishDefault(
      authUserId,
      orgId,
      method === 'fixed_rate'
        ? {
            ...rest,
            kind: subject ? 'subject_family_price' : 'organization_family_price',
          }
        : {
            ...rest,
            kind: subject ? 'subject_margin' : 'organization_margin',
            marginUnit: method === 'plus_percent' ? 'percentage' : 'fixed',
          },
    );
  }

  private async publishTutorPricing(
    authUserId: string,
    orgId: string,
    tutorProfileId: string,
    input: {
      subjectId?: string;
      currency: string;
      amount: number;
      effectiveFrom: string;
      reason: string;
      kind:
        | 'tutor_family_price'
        | 'tutor_subject_family_price'
        | 'tutor_margin'
        | 'tutor_subject_margin';
      marginUnit: 'fixed' | 'percentage' | null;
      action: 'tutor_family_price_published' | 'tutor_margin_published';
    },
  ) {
    const actorId = await this.requireBillingStaff(authUserId, orgId, 'billing.settings');
    const effectiveFrom = requirePricingDate(input.effectiveFrom);
    const { kind } = input;
    await assertFamilyPricingCurrency(this.prisma, orgId, input.currency, new Date());
    try {
      return await this.prisma.$transaction(async (tx) => {
        const [tutor] = await tx.$queryRaw<Array<{ id: string }>>`
          select profile_id as id from public.educator_profiles
           where org_id = ${orgId}::uuid and profile_id = ${tutorProfileId}::uuid
             and deleted_at is null
        `;
        if (!tutor) throw new NotFoundException('Tutor not found');
        if (input.subjectId) {
          const [subject] = await tx.$queryRaw<Array<{ id: string }>>`
            select id from public.org_subject_catalog
             where org_id = ${orgId}::uuid and id = ${input.subjectId}::uuid
               and is_active and deleted_at is null
          `;
          if (!subject) throw new BadRequestException('Active subject required');
        }
        const setting = await tx.tutoringPricingSetting.create({
          data: {
            orgId,
            kind,
            tutorProfileId,
            subjectId: input.subjectId ?? null,
            currency: input.currency,
            amount: input.amount,
            marginUnit: input.marginUnit,
            effectiveFrom,
          },
          select: { id: true },
        });
        await recordBillingAudit(tx, {
          orgId,
          actorId,
          actorKind: 'staff',
          action: input.action,
          targetId: setting.id,
          reason: input.reason.trim(),
          requestSource: 'billing-api',
          beforeValues: {},
          afterValues: {
            kind,
            tutorProfileId,
            subjectId: input.subjectId ?? null,
            currency: input.currency,
            amount: input.amount,
            ...(input.marginUnit ? { marginUnit: input.marginUnit } : {}),
            effectiveFrom: input.effectiveFrom,
          },
        });
        return setting;
      });
    } catch (error) {
      rethrowPricingConflict(error);
    }
  }

  async publishTutorBookingTerms(
    authUserId: string,
    orgId: string,
    tutorProfileId: string,
    input: TutorBookingTermsSubmission,
  ) {
    const actorId = await this.requireBillingStaff(authUserId, orgId, 'billing.settings');
    const effectiveFrom = requirePricingDate(input.effectiveFrom);
    const [qualified] = await this.prisma.$queryRaw<Array<{ qualified: boolean }>>`
      select exists (
        select 1 from public.org_subject_catalog subject
        join public.educator_profile_subjects qualification
          on qualification.org_id = subject.org_id
         and qualification.profile_id = ${tutorProfileId}::uuid
         and qualification.deleted_at is null
         and ${subjectKeySql('qualification.subject')} = subject.subject_key
        join public.educator_profiles tutor
          on tutor.org_id = qualification.org_id
         and tutor.profile_id = qualification.profile_id
         and tutor.deleted_at is null
        where subject.org_id = ${orgId}::uuid and subject.id = ${input.subjectId}::uuid
          and subject.is_active and subject.deleted_at is null
      ) as qualified
    `;
    if (!qualified?.qualified)
      throw new BadRequestException('Tutor is not qualified for this subject');

    try {
      return await this.prisma.$transaction(async (tx) => {
        const terms = await tx.tutorBookingTerm.create({
          data: {
            orgId,
            tutorProfileId,
            subjectId: input.subjectId,
            effectiveFrom,
            paymentOption: input.paymentOption,
            introductoryOffer: input.introductoryOffer,
            createdByAccountId: actorId,
          },
          select: { id: true },
        });
        await recordBillingAudit(tx, {
          orgId,
          actorKind: 'staff',
          actorId,
          action: 'tutor_booking_terms_published',
          targetId: terms.id,
          reason: input.reason.trim(),
          requestSource: 'billing-api',
          beforeValues: {},
          afterValues: {
            tutorProfileId,
            subjectId: input.subjectId,
            effectiveFrom: input.effectiveFrom,
            paymentOption: input.paymentOption,
            introductoryOffer: input.introductoryOffer,
          },
        });
        return { id: terms.id };
      });
    } catch (error) {
      rethrowPricingConflict(error);
    }
  }

  private async readTutorPricing(
    orgId: string,
    tutorProfileId: string,
    requestedCurrency: string | undefined,
    asOf: string,
  ): Promise<TutorPricingWithBoundsVM> {
    const tutor = { id: tutorProfileId };
    const date = requirePricingDate(asOf);
    const billingCurrency = (
      await this.prisma.orgBillingSetting.findFirst({
        where: { orgId, effectiveFrom: { lte: date } },
        orderBy: { effectiveFrom: 'desc' },
        select: { currency: true },
      })
    )?.currency;
    if (!billingCurrency && !requestedCurrency) {
      throw new BadRequestException('Billing is not set up for this organization yet');
    }
    // Rates are in the currency the tutor is paid in that month (ADR-026).
    const currency =
      requestedCurrency ??
      (await payCurrencyFor(
        this.prisma,
        orgId,
        tutor.id,
        monthOf(asOf),
        billingCurrency!,
      ));
    // ADR-042 §3: the academy's default rate covers subjects without one of their own.
    const academyDefault = await this.prisma.tutoringPricingSetting.findFirst({
      where: {
        orgId,
        kind: 'organization_rate',
        currency,
        effectiveFrom: { lte: date },
      },
      orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
      select: { amount: true, effectiveFrom: true },
    });
    const academyRate =
      academyDefault && academyDefault.amount > 0
        ? {
            amountMinor: academyDefault.amount,
            effectiveFrom: academyDefault.effectiveFrom.toISOString().slice(0, 10),
          }
        : null;
    const ownSubjectRates = await this.prisma.$queryRaw<
      Array<Omit<TutorSubjectRateVM, 'bookingTerms' | 'rateBounds'>>
    >`
      select subject.id as "subjectId", subject.subject,
             defaults.rate as "defaultRate", current_rate.rate as "currentRate",
             upcoming.rate as "upcomingRate", pending.rate as "pendingRate",
             declined.rate as "declinedRate"
      from public.org_subject_catalog subject
      left join lateral (
        select jsonb_build_object('amountMinor', amount, 'effectiveFrom', to_char(effective_from, 'YYYY-MM-DD')) as rate
        from public.tutoring_pricing_settings
        where org_id = subject.org_id and subject_id = subject.id and currency = ${currency}
          and kind = 'subject_rate' and effective_from <= ${date}::date
        order by effective_from desc limit 1
      ) defaults on true
      left join lateral (
        select jsonb_build_object('amountMinor', amount, 'effectiveFrom', to_char(effective_from, 'YYYY-MM-DD')) as rate
        from public.tutoring_pricing_settings
        where org_id = subject.org_id and subject_id = subject.id and currency = ${currency}
          and kind = 'tutor_rate' and tutor_profile_id = ${tutor.id}::uuid
          and approved_at <= now() and effective_from <= ${date}::date
        order by effective_from desc limit 1
      ) current_rate on true
      left join lateral (
        select jsonb_build_object('amountMinor', amount, 'effectiveFrom', to_char(effective_from, 'YYYY-MM-DD')) as rate
        from public.tutoring_pricing_settings
        where org_id = subject.org_id and subject_id = subject.id and currency = ${currency}
          and kind = 'tutor_rate' and tutor_profile_id = ${tutor.id}::uuid
          and approved_at <= now() and effective_from > ${date}::date
        order by effective_from asc limit 1
      ) upcoming on true
      left join lateral (
        select jsonb_build_object('amountMinor', amount, 'effectiveFrom', to_char(effective_from, 'YYYY-MM-DD')) as rate
        from public.tutoring_pricing_settings
        where org_id = subject.org_id and subject_id = subject.id and currency = ${currency}
          and kind = 'tutor_rate' and tutor_profile_id = ${tutor.id}::uuid
          and approved_at is null and declined_at is null
        order by effective_from asc limit 1
      ) pending on true
      left join lateral (
        ${declinedRateSql(
          Prisma.sql`org_id = subject.org_id and subject_id = subject.id and currency = ${currency}
          and kind = 'tutor_rate' and tutor_profile_id = ${tutor.id}::uuid`,
        )}
      ) declined on true
      where subject.org_id = ${orgId}::uuid and subject.is_active and subject.deleted_at is null
        and exists (
          select 1 from public.educator_profile_subjects qualification
          where qualification.org_id = subject.org_id and qualification.profile_id = ${tutor.id}::uuid
            and qualification.deleted_at is null
            and ${subjectKeySql('qualification.subject')} = subject.subject_key
        )
      order by subject.sort_order, subject.subject, subject.id
    `;
    const subjectRates = ownSubjectRates.map((subject) => ({
      ...subject,
      defaultRate: subject.defaultRate ?? academyRate,
      ...(subject.defaultRate
        ? { defaultRateSource: 'subject' as const }
        : academyRate
          ? { defaultRateSource: 'academy' as const }
          : {}),
    }));
    const classroomRates = await this.readOwnClassroomRates(
      orgId,
      tutor.id,
      currency,
      date,
    );
    const [terms, offerings, rateBounds] = await Promise.all([
      this.prisma.tutorBookingTerm.findMany({
        where: {
          orgId,
          tutorProfileId: tutor.id,
          subjectId: { in: subjectRates.map((subject) => subject.subjectId) },
          effectiveFrom: { lte: date },
        },
        orderBy: { effectiveFrom: 'desc' },
      }),
      this.prisma.tutoringClassOffering.findMany({
        where: {
          orgId,
          effectiveFrom: { lte: date },
          OR: [
            { subjectId: null },
            { subjectId: { in: subjectRates.map((subject) => subject.subjectId) } },
          ],
        },
        orderBy: { effectiveFrom: 'desc' },
      }),
      this.prisma.tutoringRateBound.findMany({
        where: {
          orgId,
          currency,
          effectiveFrom: { lte: date },
          OR: [
            { subjectId: null },
            {
              subjectId: {
                in: [
                  ...subjectRates.map((subject) => subject.subjectId),
                  ...classroomRates.flatMap((classroom) =>
                    classroom.taughtSubjectId ? [classroom.taughtSubjectId] : [],
                  ),
                ],
              },
            },
          ],
        },
        orderBy: { effectiveFrom: 'desc' },
      }),
    ]);
    const boundsFor = (subjectId: string | null): TutorRateBoundsVM | null => {
      const bounds =
        rateBounds.find((row) => row.subjectId === subjectId) ??
        rateBounds.find((row) => row.subjectId === null);
      return bounds
        ? {
            effectiveFrom: bounds.effectiveFrom.toISOString().slice(0, 10),
            minimumMinor: bounds.minimum,
            maximumMinor: bounds.maximum,
            allowTutorSubmission: bounds.allowTutorSubmission,
            requireStaffApproval: bounds.requireStaffApproval,
          }
        : null;
    };
    const subjects: TutorSubjectRateVM[] = subjectRates.map((subject) => {
      const own = terms.find((term) => term.subjectId === subject.subjectId);
      const fallback =
        offerings.find((offering) => offering.subjectId === subject.subjectId) ??
        offerings.find((offering) => offering.subjectId === null);
      const mappedBounds = boundsFor(subject.subjectId);
      if (!own && !fallback) {
        return { ...subject, bookingTerms: null, rateBounds: mappedBounds };
      }
      const source = own ?? fallback!;
      return {
        ...subject,
        bookingTerms: {
          paymentOption: (own?.paymentOption ?? fallback!.defaultPaymentOption) as
            | 'lesson_credit'
            | 'pay_after',
          introductoryOffer: source.introductoryOffer as
            | 'none'
            | 'first_recurring_lesson_free'
            | 'first_week_free',
          effectiveFrom: source.effectiveFrom.toISOString().slice(0, 10),
          inherited: !own,
        },
        rateBounds: mappedBounds,
      };
    });
    const classrooms: TutorClassroomRateVM[] = classroomRates.map(
      ({ taughtSubjectId, ...classroom }) => ({
        ...classroom,
        rateBounds: boundsFor(taughtSubjectId),
      }),
    );
    return {
      currency,
      billingCurrency: billingCurrency ?? currency,
      asOf,
      subjects,
      classrooms,
      // Kept temporarily for older clients. New clients read each subject's policy.
      bounds: subjects[0]?.rateBounds ?? null,
    };
  }

  /** The classrooms this tutor teaches now (see `taughtClassroomsSql`), with their own and the academy's rates there. */
  private readOwnClassroomRates(
    orgId: string,
    tutorProfileId: string,
    currency: string,
    date: Date,
  ) {
    const rate = (where: Prisma.Sql, order: Prisma.Sql) => Prisma.sql`(
      select jsonb_build_object('amountMinor', amount, 'effectiveFrom', to_char(effective_from, 'YYYY-MM-DD'))
        from public.tutoring_pricing_settings
       where org_id = space.org_id and classroom_id = space.classroom_id and currency = ${currency}
         and ${where}
       order by ${order}, created_at desc limit 1
    )`;
    const staff = Prisma.sql`kind = 'classroom_rate' and learner_profile_id is null`;
    const own = Prisma.sql`kind = 'tutor_classroom_rate' and tutor_profile_id = ${tutorProfileId}::uuid`;
    return this.prisma.$queryRaw<
      Array<Omit<TutorClassroomRateVM, 'rateBounds'> & { taughtSubjectId: string | null }>
    >`
      select space.classroom_id as "classroomId", space.title as classroom,
             space.learner_name as "learnerDisplayName", subject.subject,
             space.subject_id as "subjectId", space.taught_subject_id as "taughtSubjectId",
             space.in_billing as "inBilling",
             ${rate(
               Prisma.sql`${staff} and effective_from <= ${date}::date`,
               Prisma.sql`effective_from desc`,
             )} as "academyRate",
             ${rate(
               Prisma.sql`${staff} and effective_from > ${date}::date`,
               Prisma.sql`effective_from asc`,
             )} as "academyUpcomingRate",
             ${rate(
               Prisma.sql`${own} and approved_at <= now() and effective_from <= ${date}::date`,
               Prisma.sql`effective_from desc`,
             )} as "currentRate",
             ${rate(
               Prisma.sql`${own} and approved_at <= now() and effective_from > ${date}::date`,
               Prisma.sql`effective_from asc`,
             )} as "upcomingRate",
             ${rate(Prisma.sql`${own} and approved_at is null and declined_at is null`, Prisma.sql`effective_from asc`)} as "pendingRate",
             (${declinedRateSql(
               Prisma.sql`org_id = space.org_id and classroom_id = space.classroom_id
                 and currency = ${currency} and ${own}`,
             )}) as "declinedRate"
        from (${taughtClassroomsSql(orgId, tutorProfileId)}) space
        left join public.org_subject_catalog subject
          on subject.org_id = space.org_id and subject.id = space.taught_subject_id
       order by space.title, space.learner_name, space.classroom_id
    `;
  }

  /**
   * The signed-in tutor's own rate for one classroom they teach now. It follows
   * the academy's rate bounds and approval rule like a subject rate, overrides
   * their subject rate there, and cannot be backdated: once in effect it
   * reprices that classroom's unbilled lessons from its date.
   */
  async submitClassroomRateAsTutor(
    authUserId: string,
    orgId: string,
    classroomId: string,
    input: TutorClassroomRateSubmission,
  ) {
    const tutor = await this.requireTutor(authUserId, orgId);
    const effectiveFrom = requirePricingDate(input.effectiveFrom);

    try {
      return await this.prisma.$transaction(async (tx) => {
        const bounds = await this.requireOwnClassroomRate(
          tx,
          orgId,
          tutor.id,
          classroomId,
          input,
        );
        const createdAt = new Date();
        const approvedAt = bounds.requireStaffApproval === false ? createdAt : null;
        // Without staff approval the rate counts at once, so its notice is settled here.
        const change = approvedAt
          ? await readClassroomRateChange(
              tx,
              {
                orgId,
                kind: 'tutor_classroom_rate',
                classroomId,
                tutorProfileId: tutor.id,
                currency: input.currency,
                amount: input.amount,
                effectiveFrom: input.effectiveFrom,
              },
              createdAt,
            )
          : null;
        assertRateChangeCanMove(change);
        const moved = movedStart(change);
        const rate = await tx.tutoringPricingSetting.create({
          data: {
            orgId,
            kind: 'tutor_classroom_rate',
            classroomId,
            tutorProfileId: tutor.id,
            effectiveFrom: moved.effectiveFrom
              ? parsePricingDate(moved.effectiveFrom)
              : effectiveFrom,
            currency: input.currency,
            amount: input.amount,
            createdAt,
            approvedAt,
          },
          select: { id: true },
        });
        await recordBillingAudit(tx, {
          orgId,
          actorId: tutor.account_id,
          actorKind: 'tutor',
          action: 'tutor_classroom_rate_submitted',
          targetId: rate.id,
          reason: input.reason.trim(),
          requestSource: 'billing-api',
          beforeValues: {},
          afterValues: {
            classroomId,
            tutorProfileId: tutor.id,
            effectiveFrom: moved.effectiveFrom ?? input.effectiveFrom,
            ...(moved.effectiveFrom ? { requestedFrom: input.effectiveFrom } : {}),
            currency: input.currency,
            amount: input.amount,
            approvedAt: approvedAt?.toISOString() ?? null,
          },
        });
        await notifyClassroomRateChange(tx, orgId, rate.id, classroomId, change);
        if (!approvedAt)
          await notifyTutorRateSubmitted(tx, orgId, rate.id, tutor.account_id);
        return { id: rate.id, approved: approvedAt !== null, ...moved };
      });
    } catch (error) {
      rethrowPricingConflict(error);
    }
  }

  /**
   * What the tutor's own classroom rate would do before they send it (#369).
   * It answers with their pay and the start date; the family's price and the
   * margin stay with staff.
   */
  async previewClassroomRateAsTutor(
    authUserId: string,
    orgId: string,
    classroomId: string,
    input: Omit<TutorClassroomRateSubmission, 'reason'>,
  ): Promise<TutorOwnRatePreviewVM> {
    const tutor = await this.requireTutor(authUserId, orgId);
    const bounds = await this.requireOwnClassroomRate(
      this.prisma,
      orgId,
      tutor.id,
      classroomId,
      input,
    );
    const preview = await this.previewClassroomRate({
      orgId,
      kind: 'tutor_classroom_rate',
      classroomId,
      tutorProfileId: tutor.id,
      currency: input.currency,
      amount: input.amount,
      effectiveFrom: input.effectiveFrom,
    });
    return {
      currency: input.currency,
      requestedFrom: input.effectiveFrom,
      requiresApproval: bounds.requireStaffApproval !== false,
      change: preview && {
        effectiveFrom: preview.change.effectiveFrom,
        noticeDays: preview.change.noticeDays,
        tutorPayBeforeMinor: preview.change.before.tutorPayMinor,
        tutorPayAfterMinor: preview.change.after.tutorPayMinor,
        firstLessonAt: preview.firstLessonAt,
        billingTimezone: preview.change.billingTimezone,
        blockedBy: preview.change.blockedBy,
      },
    };
  }

  /** The rules a tutor's own classroom rate must meet, to preview it or to send it. */
  private async requireOwnClassroomRate(
    db: Pick<Prisma.TransactionClient, '$queryRaw' | 'tutoringRateBound'>,
    orgId: string,
    tutorProfileId: string,
    classroomId: string,
    input: Omit<TutorClassroomRateSubmission, 'reason'>,
  ) {
    const effectiveFrom = requirePricingDate(input.effectiveFrom);
    if (input.effectiveFrom < new Date().toISOString().slice(0, 10)) {
      throw new BadRequestException('A classroom rate cannot start in the past');
    }
    const [teaches] = await db.$queryRaw<Array<{ id: string }>>`
      select taught.classroom_id as id
        from (${taughtClassroomsSql(orgId, tutorProfileId)}) taught
       where taught.classroom_id = ${classroomId}::uuid
       limit 1
    `;
    if (!teaches) {
      throw new BadRequestException('You can only set rates for classrooms you teach');
    }
    const bounds = await assertTutorRateWithinBounds(db.tutoringRateBound, {
      orgId,
      subjectId: await readClassroomSubjectId(db, orgId, classroomId),
      currency: input.currency,
      effectiveFrom,
      amount: input.amount,
    });
    if (!bounds?.allowTutorSubmission) {
      throw new ForbiddenException('Tutor rate submission is disabled');
    }
    return bounds;
  }

  private async requireTutor(authUserId: string, orgId: string) {
    const tutors = await this.prisma.$queryRaw<Array<{ id: string; account_id: string }>>`
      select profile.id, account.id as account_id
      from public.accounts account
      join public.profiles profile on profile.org_id = account.org_id and profile.account_id = account.id
      join public.educator_profiles tutor on tutor.org_id = profile.org_id and tutor.profile_id = profile.id
      where account.org_id = ${orgId}::uuid and account.auth_user_id = ${authUserId}::uuid
        and account.status = 'active' and account.deleted_at is null
        and profile.kind = 'educator' and profile.deleted_at is null and tutor.deleted_at is null
      limit 2
    `;
    const [tutor] = tutors;
    if (!tutor || tutors.length !== 1)
      throw new ForbiddenException('Active tutor account required');
    return tutor;
  }

  private async submitRate(
    orgId: string,
    input: TutorRateSubmission,
    actor: { id: string; kind: 'staff' | 'tutor' },
  ) {
    const effectiveFrom = requirePricingDate(input.effectiveFrom);

    try {
      return await this.prisma.$transaction(async (tx) => {
        const qualified = await tx.$queryRaw<Array<{ qualified: boolean }>>`
          select exists (
            select 1 from public.org_subject_catalog subject
            join public.educator_profile_subjects qualification
              on qualification.org_id = subject.org_id
             and ${subjectKeySql('qualification.subject')} = subject.subject_key
             and qualification.deleted_at is null
            join public.educator_profiles tutor
              on tutor.org_id = qualification.org_id
             and tutor.profile_id = qualification.profile_id
             and tutor.deleted_at is null
            where subject.org_id = ${orgId}::uuid
              and subject.id = ${input.subjectId}::uuid
              and subject.is_active and subject.deleted_at is null
              and tutor.profile_id = ${input.tutorProfileId}::uuid
          ) as qualified
        `;
        if (!qualified[0]?.qualified) {
          throw new BadRequestException('Tutor is not qualified for this subject');
        }
        const bounds = await assertTutorRateWithinBounds(tx.tutoringRateBound, {
          orgId,
          subjectId: input.subjectId,
          currency: input.currency,
          effectiveFrom,
          amount: input.amount,
        });
        if (actor.kind === 'tutor' && !bounds?.allowTutorSubmission) {
          throw new ForbiddenException('Tutor rate submission is disabled');
        }
        const createdAt = new Date();
        // Approval reviews rates tutors propose; a rate staff set applies at once.
        const approvedAt =
          actor.kind === 'staff' || bounds?.requireStaffApproval === false
            ? createdAt
            : null;
        const rate = await tx.tutoringPricingSetting.create({
          data: {
            orgId,
            kind: 'tutor_rate',
            subjectId: input.subjectId,
            tutorProfileId: input.tutorProfileId,
            effectiveFrom,
            currency: input.currency,
            amount: input.amount,
            createdAt,
            approvedAt,
          },
          select: { id: true },
        });
        await recordBillingAudit(tx, {
          orgId,
          actorId: actor.id,
          actorKind: actor.kind,
          action: 'tutor_rate_submitted',
          targetId: rate.id,
          reason: input.reason.trim(),
          requestSource: 'billing-api',
          beforeValues: {},
          afterValues: {
            subjectId: input.subjectId,
            tutorProfileId: input.tutorProfileId,
            effectiveFrom: input.effectiveFrom,
            currency: input.currency,
            amount: input.amount,
            approvedAt: approvedAt?.toISOString() ?? null,
          },
        });
        if (!approvedAt) await notifyTutorRateSubmitted(tx, orgId, rate.id, actor.id);
        return { id: rate.id };
      });
    } catch (error) {
      rethrowPricingConflict(error);
    }
  }

  async publishDefault(
    authUserId: string,
    orgId: string,
    input: PricingDefaultSubmission,
  ) {
    const actorId = await this.requireBillingStaff(authUserId, orgId, 'billing.settings');
    const effectiveFrom = requirePricingDate(input.effectiveFrom);
    const { kind, subjectId, marginUnit, currency, amount } = input;
    const academyWide =
      kind === 'organization_rate' ||
      kind === 'organization_margin' ||
      kind === 'organization_family_price';
    if (academyWide === !!subjectId) {
      throw new BadRequestException(
        'Subject pricing requires a subject and academy pricing applies to the whole academy',
      );
    }
    const isMargin = kind === 'subject_margin' || kind === 'organization_margin';
    if (isMargin !== !!marginUnit) {
      throw new BadRequestException(
        isMargin ? 'Each margin requires a unit' : 'Only a margin takes a unit',
      );
    }
    // ADR-035: family prices and margins in an enabled family currency only.
    if (
      isMargin ||
      kind === 'subject_family_price' ||
      kind === 'organization_family_price'
    )
      await assertFamilyPricingCurrency(this.prisma, orgId, currency, new Date());

    try {
      return await this.prisma.$transaction(async (tx) => {
        if (subjectId) {
          const [subject] = await tx.$queryRaw<Array<{ id: string }>>`
            select id from public.org_subject_catalog
             where org_id = ${orgId}::uuid and id = ${subjectId}::uuid
               and is_active and deleted_at is null
          `;
          if (!subject) throw new BadRequestException('Active subject required');
        }
        const setting = await tx.tutoringPricingSetting.create({
          data: { orgId, kind, subjectId, marginUnit, currency, amount, effectiveFrom },
          select: { id: true },
        });
        await recordBillingAudit(tx, {
          orgId,
          actorId,
          actorKind: 'staff',
          action: 'pricing_default_published',
          targetId: setting.id,
          reason: input.reason.trim(),
          requestSource: 'billing-api',
          beforeValues: {},
          afterValues: {
            kind,
            subjectId: subjectId ?? null,
            marginUnit: marginUnit ?? null,
            currency,
            amount,
            effectiveFrom: input.effectiveFrom,
          },
        });
        return setting;
      });
    } catch (error) {
      rethrowPricingConflict(error);
    }
  }

  /**
   * Billing staff: one classroom's billing for its admin page. Prices come from
   * the classroom's entry in its tutor's rates, so this page and the tutor's
   * agree; the history is every audited pricing change for the classroom.
   */
  async getClassroomBilling(
    authUserId: string,
    orgId: string,
    classroomId: string,
    asOf: string,
  ): Promise<ClassroomBillingVM> {
    await this.requireBillingStaff(authUserId, orgId, 'billing.view');
    const date = requirePricingDate(asOf);
    const [space] = await this.prisma.$queryRaw<ClassroomBillingRow[]>`
      select (space.status = 'active' and space.deleted_at is null
               and space.archived_at is null) as priceable,
             space.kind <> 'one_on_one' as "isGroup",
             tutor.id as "tutorProfileId", tutor.display_name as "tutorName"
        from public.learning_spaces space
        left join lateral (
          select * from public.tutoring_enrollments candidate
           where candidate.org_id = space.org_id and candidate.classroom_id = space.id
           order by (candidate.status = 'active') desc, candidate.created_at desc
           limit 1
        ) enrollment on true
        left join public.profiles tutor
          on tutor.org_id = space.org_id and tutor.id = coalesce(
            case when enrollment.id is not null then ${CURRENT_TUTOR_SQL} end,
            (select member.profile_id from public.learning_space_participants member
               join public.educator_profiles educator
                 on educator.org_id = member.org_id and educator.profile_id = member.profile_id
                and educator.deleted_at is null
              where member.org_id = space.org_id and member.learning_space_id = space.id
                and member.deleted_at is null
              order by member.created_at
              limit 1)
          )
       where space.org_id = ${orgId}::uuid and space.id = ${classroomId}::uuid
    `;
    if (!space) throw new NotFoundException('Classroom not found');
    // Every student in the class, and anyone billed in it who has left.
    const students = await this.prisma.$queryRaw<ClassroomStudentRow[]>`
      select learner.id as "learnerProfileId", learner.display_name as "learnerName",
             enrollment.id as "enrollmentId", enrollment.status as "enrollmentStatus",
             enrollment.billing_family_id as "familyId", family.display_name as "familyName",
             taught.subject, ${TAUGHT_SUBJECT_SQL} as "subjectId",
             enrollment.billing_currency as "billingCurrency",
             (enrollment.policy_snapshot ->> 'baseMinutes')::int as "baseMinutes",
             coalesce((
               select change.to_option from public.tutoring_payment_option_changes change
                where change.org_id = enrollment.org_id and change.enrollment_id = enrollment.id
                  and change.effective_from <= current_date
                order by change.effective_from desc, change.created_at desc
                limit 1
             ), enrollment.payment_option) as "paymentOption",
             to_char(enrollment.billing_start_date, 'YYYY-MM-DD') as "billingStartDate"
        from public.profiles learner
        left join lateral (
          select * from public.tutoring_enrollments candidate
           where candidate.org_id = learner.org_id and candidate.classroom_id = ${classroomId}::uuid
             and candidate.learner_profile_id = learner.id
           order by (candidate.status = 'active') desc, candidate.created_at desc
           limit 1
        ) enrollment on true
        left join public.families family
          on family.org_id = enrollment.org_id and family.id = enrollment.billing_family_id
        left join public.org_subject_catalog taught
          on taught.org_id = enrollment.org_id and taught.id = ${TAUGHT_SUBJECT_SQL}
       where learner.org_id = ${orgId}::uuid
         and (enrollment.id is not null or (learner.kind = 'child' and learner.deleted_at is null
           and exists (
             select 1 from public.learning_space_participants member
              where member.org_id = learner.org_id and member.profile_id = learner.id
                and member.learning_space_id = ${classroomId}::uuid
                and member.deleted_at is null)))
       order by (enrollment.id is null), (enrollment.status = 'withdrawn'),
                learner.display_name, learner.id
    `;

    let rates: TutorClassroomRateVM | null = null;
    let subjectRate: TutorRateVersionVM | null = null;
    let hourlyPrice: TutorHourlyPriceVM | null = null;
    let rateCurrency: string | null = null;
    let billingCurrency: string | null = null;
    if (space.tutorProfileId) {
      const pricing = await this.withFamilyPrices(
        orgId,
        space.tutorProfileId,
        await this.readTutorPricing(orgId, space.tutorProfileId, undefined, asOf),
      );
      rateCurrency = pricing.currency;
      billingCurrency = pricing.billingCurrency ?? pricing.currency;
      rates =
        pricing.classrooms.find((entry) => entry.classroomId === classroomId) ?? null;
      const subject = rates?.subjectId
        ? pricing.subjects.find((entry) => entry.subjectId === rates?.subjectId)
        : undefined;
      subjectRate = subject?.currentRate ?? subject?.defaultRate ?? null;
      hourlyPrice = subject?.hourlyPrice ?? null;
    }
    const subjectId =
      students.find((row) => row.subjectId)?.subjectId ?? rates?.subjectId ?? null;
    const offering = await this.prisma.tutoringClassOffering.findFirst({
      where: {
        orgId,
        effectiveFrom: { lte: date },
        OR: [{ subjectId: null }, ...(subjectId ? [{ subjectId }] : [])],
      },
      // The subject's own offering first, then the academy's.
      orderBy: [{ subjectId: { sort: 'asc', nulls: 'last' } }, { effectiveFrom: 'desc' }],
      select: { baseMinutes: true },
    });
    const baseMinutes =
      students.find((row) => row.baseMinutes)?.baseMinutes ??
      offering?.baseMinutes ??
      null;
    const studentPrices = await this.prisma.tutoringPricingSetting.findMany({
      where: {
        orgId,
        classroomId,
        learnerProfileId: { not: null },
        kind: { in: ['classroom_rate', 'classroom_family_price'] },
      },
      orderBy: [{ effectiveFrom: 'asc' }, { createdAt: 'asc' }],
      select: {
        learnerProfileId: true,
        kind: true,
        currency: true,
        amount: true,
        effectiveFrom: true,
      },
    });
    const versions = (
      learnerProfileId: string,
      kind: string,
      currency: string | null,
    ): FamilyPriceVersionsVM =>
      priceVersions(
        studentPrices.filter(
          (row) =>
            row.learnerProfileId === learnerProfileId &&
            row.kind === kind &&
            row.currency === currency,
        ),
        asOf,
      );
    const now = new Date();

    return {
      classroomId,
      asOf,
      priceable: space.priceable,
      group: space.isGroup || students.length > 1,
      baseMinutes,
      students: await Promise.all(
        students.map(async (row) => ({
          learnerProfileId: row.learnerProfileId,
          learnerName: row.learnerName,
          enrollment: row.enrollmentId
            ? {
                id: row.enrollmentId,
                status: row.enrollmentStatus as ClassroomBillingEnrollmentVM['status'],
                familyId: row.familyId as string,
                familyName: row.familyName,
                learnerName: row.learnerName,
                subject: row.subject,
                paymentOption:
                  row.paymentOption as ClassroomBillingEnrollmentVM['paymentOption'],
                billingStartDate: row.billingStartDate as string,
              }
            : null,
          tutorPay: versions(row.learnerProfileId, 'classroom_rate', rateCurrency),
          familyPrice: versions(
            row.learnerProfileId,
            'classroom_family_price',
            billingCurrency,
          ),
          hourlyPrice:
            space.tutorProfileId && subjectId && baseMinutes && billingCurrency
              ? await this.studentHourlyPrice({
                  orgId,
                  classroomId,
                  tutorProfileId: space.tutorProfileId,
                  subjectId,
                  baseMinutes,
                  billingCurrency,
                  learnerProfileId: row.learnerProfileId,
                  enrollmentId: row.enrollmentId,
                  asOf,
                  now,
                })
              : null,
        })),
      ),
      tutor: space.tutorProfileId
        ? { profileId: space.tutorProfileId, name: space.tutorName }
        : null,
      rateCurrency,
      billingCurrency,
      rates,
      subjectRate,
      hourlyPrice,
      history: await this.readClassroomPricingHistory(orgId, classroomId),
    };
  }

  /** What an hour costs one student's family on a date, with the class's and their own prices. */
  private async studentHourlyPrice(input: {
    orgId: string;
    classroomId: string;
    tutorProfileId: string;
    subjectId: string;
    baseMinutes: number;
    billingCurrency: string;
    learnerProfileId: string;
    enrollmentId: string | null;
    asOf: string;
    now: Date;
  }): Promise<TutorHourlyPriceVM | null> {
    const { orgId, classroomId, tutorProfileId, billingCurrency, asOf, now } = input;
    const share = input.enrollmentId
      ? (
          await readClassShares(this.prisma, {
            orgId,
            classroomId,
            enrollmentId: input.enrollmentId,
            dates: [asOf],
          })
        ).get(asOf)
      : undefined;
    const settings = await readFamilyCurrencySettings(
      this.prisma,
      orgId,
      billingCurrency,
    );
    const quotes = await readEffectiveLessonQuotes(
      this.prisma.tutoringPricingSetting,
      {
        orgId,
        currency: billingCurrency,
        subjectId: input.subjectId,
        qualifiedTutorProfileId: tutorProfileId,
        classroomId,
        learnerProfileId: input.learnerProfileId,
        ...(share ? { payShares: new Map([[asOf, share]]) } : {}),
        quotedAt: now,
        baseMinutes: input.baseMinutes,
        lessonMinutes: 60,
        roundingStepMinor:
          settings.get(billingCurrency)?.roundingStepMinor ??
          defaultRoundingStepMinor(billingCurrency),
        pay: await readTutorPay(this.prisma, {
          orgId,
          tutorProfileId,
          billingCurrency,
          lessonDates: [asOf],
          now,
        }),
      },
      [asOf],
    );
    return hourlyPriceOf(quotes.get(asOf));
  }

  /** Audited pricing changes for one classroom, newest first, with who made them. */
  private async readClassroomPricingHistory(
    orgId: string,
    classroomId: string,
  ): Promise<ClassroomBillingAuditEventVM[]> {
    const settings = await this.prisma.tutoringPricingSetting.findMany({
      where: { orgId, classroomId },
      select: { id: true, learnerProfileId: true },
    });
    const rows = await this.prisma.auditEvent.findMany({
      where: {
        orgId,
        action: { startsWith: BILLING_ACTION_PREFIX },
        OR: [
          { targetId: { in: settings.map((setting) => setting.id) } },
          { afterValues: { path: ['classroomId'], equals: classroomId } },
        ],
      },
      orderBy: [{ occurredAt: 'desc' }, { id: 'asc' }],
      take: CLASSROOM_HISTORY_LIMIT,
    });
    const events = rows.map(toBillingAuditRow);
    const actorIds = [
      ...new Set(events.flatMap((event) => (event.actorId ? [event.actorId] : []))),
    ];
    const actors = actorIds.length
      ? await this.prisma.$queryRaw<Array<{ accountId: string; name: string | null }>>`
          select distinct on (profile.account_id)
                 profile.account_id as "accountId", profile.display_name as name
            from public.profiles profile
           where profile.org_id = ${orgId}::uuid and profile.deleted_at is null
             and profile.account_id = any(${actorIds}::uuid[])
           order by profile.account_id, profile.created_at
        `
      : [];
    const nameOf = new Map(actors.map((actor) => [actor.accountId, actor.name]));
    const learnerIds = settings.flatMap((setting) =>
      setting.learnerProfileId ? [setting.learnerProfileId] : [],
    );
    const learnerNames = new Map(
      learnerIds.length
        ? (
            await this.prisma.$queryRaw<Array<{ id: string; name: string | null }>>`
              select id, display_name as name from public.profiles
               where org_id = ${orgId}::uuid and id = any(${learnerIds}::uuid[])`
          ).map((row) => [row.id, row.name] as const)
        : [],
    );
    return events.map((event) => {
      const after = (event.afterValues ?? {}) as Record<string, unknown>;
      const text = (key: string) =>
        typeof after[key] === 'string' ? (after[key] as string) : null;
      const unit = text('marginUnit');
      return {
        id: event.id,
        action: event.action,
        createdAt: event.createdAt.toISOString(),
        actorKind: event.actorKind,
        actorName: event.actorId ? (nameOf.get(event.actorId) ?? null) : null,
        reason: event.reason,
        kind: text('kind'),
        currency: text('currency'),
        amountMinor: typeof after.amount === 'number' ? after.amount : null,
        marginUnit: unit === 'fixed' || unit === 'percentage' ? unit : null,
        effectiveFrom: text('effectiveFrom'),
        requestedFrom: text('requestedFrom'),
        tutorAgreement: text('tutorAgreement'),
        learnerName: learnerNames.get(text('learnerProfileId') ?? '') ?? null,
      };
    });
  }

  /**
   * ADR-042 §2: saves what the tutor is paid and the family pays in a class, or
   * for one student in it. Both start together, on the date the families'
   * notice allows, with one reason.
   */
  async publishClassroomPrices(
    authUserId: string,
    orgId: string,
    classroomId: string,
    input: PublishClassroomPricesPayload,
  ): Promise<{ ids: string[] } & RateChangeMovedVM> {
    const actorId = await this.requireBillingStaff(authUserId, orgId, 'billing.settings');
    const effectiveFrom = requirePricingDate(input.effectiveFrom);
    const { learnerProfileId = null } = input;
    const reason = input.reason.trim();
    const prices = [
      ...(input.familyPrice
        ? [{ kind: 'classroom_family_price' as const, ...input.familyPrice }]
        : []),
      ...(input.tutorPay ? [{ kind: 'classroom_rate' as const, ...input.tutorPay }] : []),
    ].map(({ amountMinor, ...price }) => ({ ...price, amount: amountMinor }));
    const [main, ...alongside] = prices;
    if (!main)
      throw new BadRequestException('Enter what the tutor is paid or the family pays');
    if (input.familyPrice?.amountMinor)
      await assertFamilyPricingCurrency(
        this.prisma,
        orgId,
        input.familyPrice.currency,
        new Date(),
      );

    try {
      return await this.prisma.$transaction(async (tx) => {
        const [classroom] = await tx.$queryRaw<Array<{ hasStudent: boolean }>>`
          select (${learnerProfileId}::uuid is null or exists (
                   select 1 from public.learning_space_participants member
                     join public.profiles child
                       on child.org_id = member.org_id and child.id = member.profile_id
                      and child.kind = 'child'
                    where member.org_id = space.org_id and member.learning_space_id = space.id
                      and member.profile_id = ${learnerProfileId}::uuid
                      and member.deleted_at is null)) as "hasStudent"
            from public.learning_spaces space
           where space.org_id = ${orgId}::uuid and space.id = ${classroomId}::uuid
             and space.status = 'active'
             and space.deleted_at is null and space.archived_at is null
        `;
        if (!classroom) throw new BadRequestException('Active classroom required');
        if (!classroom.hasStudent)
          throw new BadRequestException('This student is not in the classroom');
        const change = await readClassroomRateChange(
          tx,
          {
            orgId,
            classroomId,
            learnerProfileId,
            ...main,
            alongside,
            effectiveFrom: input.effectiveFrom,
          },
          new Date(),
        );
        assertRateChangeCanMove(change);
        const moved = movedStart(change);
        const ids: string[] = [];
        for (const { kind, currency, amount } of prices) {
          const setting = await tx.tutoringPricingSetting.create({
            data: {
              orgId,
              kind,
              classroomId,
              learnerProfileId,
              currency,
              amount,
              effectiveFrom: moved.effectiveFrom
                ? parsePricingDate(moved.effectiveFrom)
                : effectiveFrom,
            },
            select: { id: true },
          });
          ids.push(setting.id);
          await recordBillingAudit(tx, {
            orgId,
            actorId,
            actorKind: 'staff',
            action: 'classroom_pricing_override_published',
            targetId: setting.id,
            reason,
            requestSource: 'billing-api',
            beforeValues: {},
            afterValues: {
              classroomId,
              learnerProfileId,
              kind,
              currency,
              amount,
              effectiveFrom: moved.effectiveFrom ?? input.effectiveFrom,
              ...(moved.effectiveFrom ? { requestedFrom: input.effectiveFrom } : {}),
              // The reason is also the record of what was agreed with the tutor.
              tutorAgreement: kind === 'classroom_rate' ? reason : null,
            },
          });
        }
        await notifyClassroomRateChange(tx, orgId, ids[0]!, classroomId, change);
        return { ids, ...moved };
      });
    } catch (error) {
      rethrowPricingConflict(error);
    }
  }

  async publishRateBounds(
    authUserId: string,
    orgId: string,
    input: Pick<PricingAmountSubmission, 'currency' | 'effectiveFrom' | 'reason'> & {
      subjectId: string;
      minimum: number;
      maximum: number;
      allowTutorSubmission?: boolean;
      requireStaffApproval?: boolean;
    },
  ) {
    const actorId = await this.requireBillingStaff(authUserId, orgId, 'billing.settings');
    const effectiveFrom = requirePricingDate(input.effectiveFrom);
    const { currency, minimum, maximum, subjectId } = input;
    const allowTutorSubmission = input.allowTutorSubmission ?? false;
    const requireStaffApproval = input.requireStaffApproval ?? true;
    if (minimum > maximum)
      throw new BadRequestException('Minimum rate exceeds maximum rate');
    try {
      return await this.prisma.$transaction(async (tx) => {
        const [subject] = await tx.$queryRaw<Array<{ id: string }>>`
          select id from public.org_subject_catalog
           where org_id = ${orgId}::uuid and id = ${subjectId}::uuid
             and is_active and deleted_at is null
        `;
        if (!subject) throw new BadRequestException('Active subject required');
        const bounds = await tx.tutoringRateBound.create({
          data: {
            orgId,
            subjectId,
            currency,
            effectiveFrom,
            minimum,
            maximum,
            allowTutorSubmission,
            requireStaffApproval,
          },
          select: { id: true },
        });
        await recordBillingAudit(tx, {
          orgId,
          actorId,
          actorKind: 'staff',
          action: 'tutor_rate_bounds_published',
          targetId: bounds.id,
          reason: input.reason.trim(),
          requestSource: 'billing-api',
          beforeValues: {},
          afterValues: {
            subjectId,
            currency,
            effectiveFrom: input.effectiveFrom,
            minimum,
            maximum,
            allowTutorSubmission,
            requireStaffApproval,
          },
        });
        return bounds;
      });
    } catch (error) {
      rethrowPricingConflict(error);
    }
  }
}
