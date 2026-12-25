import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleInit,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  LESSON_PROPOSAL_NOTE_MAX,
  WAITING_PROPOSAL_STATUSES,
  lessonProposalToPay,
  type AcceptLessonProposalPayload,
  type AcceptLessonProposalResultVM,
  type CheckoutStartVM,
  type CreateLessonProposalPayload,
  type ExtraLessonsSettings,
  type FamilyLessonProposalVM,
  type FamilyLessonProposalsVM,
  type LessonProposalOptionsVM,
  type LessonProposalStatus,
  type LessonProposalTimeStatus,
  type LessonProposalVM,
  type StaffLessonProposalsVM,
  type TutorLessonProposalsVM,
} from '@iconicedu/shared-types';
import { getLocalDate } from '@iconicedu/utils';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { recordBillingAudit } from '@iconicedu/api/modules/audit/billing-audit';
import {
  enqueueBillingNotice,
  enqueueProfileBillingNotice,
} from '@iconicedu/api/modules/billing/billing-notice-event';
import { readBalances } from '@iconicedu/api/modules/billing/credit-ledger.repository';
import { FamilyBillingService } from '@iconicedu/api/modules/billing/family-billing.service';
import type { OccurrenceLister } from '@iconicedu/api/modules/billing/lesson-charge.reader';
import { requireBillingStaff } from '@iconicedu/api/modules/billing/require-billing-staff';
import { readBillingStaffProfileIds } from '@iconicedu/api/modules/billing/tutor-rate-notices';
import { readUpcomingCreditLessons } from '@iconicedu/api/modules/billing/upcoming-lessons.reader';
import { FamilyPaymentObservers } from '@iconicedu/api/modules/payments/paid-checkout-observers';
import {
  readTutorOptionRows,
  resolveExtraLessonsSettings,
  resolveTutorOption,
  TUTOR_OPTION_REFUSALS,
} from '@iconicedu/api/lib/tutor-options/tutor-options';
import { requireGuardianForFamily } from './booking-access';
import { bookingLockKeys, takeBookingLocks } from './booking-conflict-guard';
import { ExtraLessonsService } from './extra-lessons.service';
import { readClassroomContext, type ClassroomContext } from './lesson-change-context';
import { moveNoticeHours } from './lesson-changes.service';
import { requireTutorAccount } from './tutor-account';
import {
  cardFeeFlagOn,
  chargedMinor,
  readCardFeePolicyIgnoringFlag,
} from '@iconicedu/api/modules/billing/card-fee';

type Tx = Prisma.TransactionClient;
type Db = Pick<Tx, '$queryRaw'>;

const REQUEST_SOURCE = 'lesson-proposals';
/** The family needs at least this long to answer, or the proposal isn't worth sending. */
const MIN_ANSWER_MS = 30 * 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIST_LIMIT = 100;
const NO_ACCOUNT = '00000000-0000-0000-0000-000000000000';

interface ProposalRow {
  proposalId: string;
  orgId: string;
  enrollmentId: string;
  tutorProfileId: string;
  classroomId: string | null;
  classroomTitle: string | null;
  learnerName: string | null;
  tutorName: string | null;
  familyId: string;
  familyName: string | null;
  status: LessonProposalStatus;
  note: string | null;
  paymentOption: 'lesson_credit' | 'pay_after';
  currency: string;
  settings: Record<string, unknown>;
  createdAt: Date;
  expiresAt: Date;
  declineReason: string | null;
  paymentId: string | null;
  decidedByAccountId: string | null;
  proposedByAccountId: string;
}

interface TimeRow {
  timeId: string;
  proposalId: string;
  startAt: Date;
  endAt: Date;
  status: LessonProposalTimeStatus;
  priceMinor: bigint | null;
}

interface Tutor {
  tutorProfileId: string;
  accountId: string;
  displayName: string | null;
}

function uuidOf(value: unknown, name: string) {
  if (typeof value !== 'string' || !UUID.test(value))
    throw new BadRequestException(`Invalid ${name}`);
  return value;
}

/** Monday of the week a lesson is in, in the class's billing time zone. */
export function weekOf(startAt: string, timezone: string) {
  const date = getLocalDate(startAt, timezone) ?? startAt.slice(0, 10);
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
}

function isCheckoutClosed(error: unknown) {
  if (!(error instanceof ConflictException)) return false;
  const body = error.getResponse();
  return (
    typeof body === 'object' &&
    body !== null &&
    'code' in body &&
    body.code === 'checkout_closed'
  );
}

/** "Tue 12 Jan, 17:00" in a time zone, for notices. */
function lessonLabel(startAt: Date, timezone: string) {
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: timezone,
  }).format(startAt);
}

/**
 * ADR-032 §3: a tutor proposes extra lessons on a weekly class; the family accepts all,
 * some or none, and pays first when the class's payment option asks for it (DEC-02,
 * DEC-03). Each time holds the tutor and learner while it waits (a booking claim), and
 * accepted times are booked as ADR-025 extra lessons with `booked_by = 'tutor'`.
 */
@Injectable()
export class LessonProposalsService implements OnModuleInit {
  private readonly logger = new Logger(LessonProposalsService.name);
  now = () => new Date();

  constructor(
    private readonly prisma: PrismaService,
    private readonly extraLessons: ExtraLessonsService,
    private readonly familyBilling: FamilyBillingService,
    private readonly observers: FamilyPaymentObservers,
  ) {}

  onModuleInit() {
    this.observers.register({
      onFamilyPayment: (event) =>
        event.outcome === 'paid'
          ? this.settlePayment(event.paymentId)
          : Promise.resolve(),
    });
  }

  // ------------------------------------------------------------------ tutor

  async tutorList(authUserId: string, orgId: string): Promise<TutorLessonProposalsVM> {
    const tutor = await this.requireTutorSelf(authUserId, orgId);
    const now = this.now();
    const [classrooms, rows] = await Promise.all([
      this.prisma.$queryRaw<
        Array<{
          enrollmentId: string;
          classroomId: string | null;
          classroomTitle: string | null;
          learnerName: string | null;
          subjectId: string;
        }>
      >`
        select enrollment.id as "enrollmentId", enrollment.classroom_id as "classroomId",
               space.title as "classroomTitle", learner.display_name as "learnerName",
               enrollment.subject_id as "subjectId"
          from public.tutoring_enrollments enrollment
          left join public.learning_spaces space
            on space.org_id = enrollment.org_id and space.id = enrollment.classroom_id
          left join public.profiles learner
            on learner.org_id = enrollment.org_id and learner.id = enrollment.learner_profile_id
         where enrollment.org_id = ${orgId}::uuid
           and enrollment.tutor_profile_id = ${tutor.tutorProfileId}::uuid
           and enrollment.status = 'active' and enrollment.classroom_id is not null
         order by space.title nulls last, learner.display_name
      `,
      readTutorOptionRows(this.prisma, orgId, tutor.tutorProfileId),
    ]);
    const proposals = await this.readProposals(this.prisma, {
      orgId,
      tutorProfileId: tutor.tutorProfileId,
    });
    const times = await this.readTimes(
      this.prisma,
      orgId,
      proposals.map((row) => row.proposalId),
    );
    return {
      classrooms: classrooms.map(({ subjectId, ...classroom }) => ({
        ...classroom,
        allowed: resolveTutorOption(
          rows,
          'extra_lessons',
          { tutorProfileId: tutor.tutorProfileId, subjectId },
          now,
        ).enabled,
      })),
      // Tutors see times, not what the family pays.
      proposals: proposals.map((row) => this.toVM(row, times, false)),
    };
  }

  async tutorOptions(
    authUserId: string,
    orgId: string,
    enrollmentId: string,
  ): Promise<LessonProposalOptionsVM> {
    const tutor = await this.requireTutorSelf(authUserId, orgId);
    const context = await this.tutorContext(this.prisma, orgId, enrollmentId, tutor);
    const now = this.now();
    const { allowed, settings } = await this.option(this.prisma, context, now);
    if (!allowed)
      return { unavailable: 'not_allowed', durationMinutes: 0, settings, options: [] };
    const planned = await this.extraLessons.proposalPlan(
      this.prisma,
      context,
      now,
      settings.lookAheadDays,
    );
    const used = await this.weekUse(this.prisma, context, now);
    return {
      unavailable: planned.unavailable,
      durationMinutes: planned.weekly?.durationMinutes ?? 0,
      settings,
      options: planned.options.map((option) => ({
        ...option,
        weekUsed: used.get(weekOf(option.startAt, context.timezone)) ?? 0,
      })),
    };
  }

  async propose(
    authUserId: string,
    orgId: string,
    enrollmentId: string,
    input: CreateLessonProposalPayload,
  ): Promise<LessonProposalVM> {
    const tutor = await this.requireTutorSelf(authUserId, orgId);
    const operationKey =
      typeof input?.operationKey === 'string' ? input.operationKey : '';
    if (operationKey.length < 8 || operationKey.length > 200)
      throw new BadRequestException('Invalid operationKey');
    const starts = Array.isArray(input.startAts) ? input.startAts : [];
    const requested = [...new Set(starts)].map((value) => new Date(value));
    if (!requested.length || requested.some((at) => !Number.isFinite(at.getTime())))
      throw new BadRequestException('Choose one or more of the times shown.');
    const note = typeof input.note === 'string' ? input.note.trim() : '';
    if (note.length > LESSON_PROPOSAL_NOTE_MAX)
      throw new BadRequestException(
        `Keep the note to ${LESSON_PROPOSAL_NOTE_MAX} characters.`,
      );

    const proposalId = await this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`
          select id from public.tutoring_enrollments
           where org_id = ${orgId}::uuid and id = ${enrollmentId}::uuid for update
        `;
        const replay = await tx.tutoringLessonProposal.findUnique({
          where: { orgId_operationKey: { orgId, operationKey } },
        });
        if (replay) {
          if (
            replay.enrollmentId !== enrollmentId ||
            replay.proposedByAccountId !== tutor.accountId
          )
            throw new ConflictException(
              'That operation key belongs to another proposal.',
            );
          return replay.id;
        }
        const context = await this.tutorContext(tx, orgId, enrollmentId, tutor);
        const now = this.now();
        const { allowed, settings } = await this.option(tx, context, now);
        if (!allowed) throw new ForbiddenException(TUTOR_OPTION_REFUSALS.extra_lessons);
        await takeBookingLocks(
          tx,
          bookingLockKeys(orgId, {
            tutorProfileIds: [context.tutorProfileId],
            learnerProfileIds: [context.learnerProfileId],
          }),
        );
        const planned = await this.extraLessons.proposalPlan(
          tx,
          context,
          now,
          settings.lookAheadDays,
        );
        const chosen = requested.map((at) =>
          planned.options.find((option) => Date.parse(option.startAt) === at.getTime()),
        );
        if (chosen.some((option) => !option))
          throw new ConflictException(
            'One of those times is no longer available. Choose again.',
          );
        const times = (chosen as Array<{ startAt: string; endAt: string }>).sort((a, b) =>
          a.startAt.localeCompare(b.startAt),
        );
        const used = await this.weekUse(tx, context, now);
        for (const time of times) {
          const week = weekOf(time.startAt, context.timezone);
          used.set(week, (used.get(week) ?? 0) + 1);
          if (used.get(week)! > settings.weeklyLimit)
            throw new ConflictException(
              `Up to ${settings.weeklyLimit} extra ${
                settings.weeklyLimit === 1 ? 'lesson' : 'lessons'
              } a week for this learner, counting ones already added or proposed.`,
            );
        }
        const expiresAt = await this.expiryFor(tx, context, times[0]!.startAt, now);
        const status: LessonProposalStatus = settings.staffApproval
          ? 'awaiting_staff'
          : 'awaiting_family';
        const proposal = await tx.tutoringLessonProposal.create({
          data: {
            orgId,
            enrollmentId,
            tutorProfileId: context.tutorProfileId,
            proposedByAccountId: tutor.accountId,
            note: note || null,
            status,
            settings: settings as unknown as Prisma.InputJsonValue,
            expiresAt,
            operationKey,
            createdAt: now,
          },
        });
        for (const time of times) {
          const row = await tx.tutoringLessonProposalTime.create({
            data: {
              orgId,
              proposalId: proposal.id,
              startAt: new Date(time.startAt),
              endAt: new Date(time.endAt),
            },
          });
          await this.claim(tx, context, row.id, time);
        }
        await recordBillingAudit(tx, {
          orgId,
          actorKind: 'tutor',
          actorId: tutor.accountId,
          action: 'lesson_proposal_created',
          targetId: enrollmentId,
          reason: 'Extra lessons proposed by the tutor',
          requestSource: REQUEST_SOURCE,
          beforeValues: {},
          afterValues: {
            proposalId: proposal.id,
            status,
            times: times.map((time) => time.startAt),
            expiresAt: expiresAt.toISOString(),
          },
        });
        if (status === 'awaiting_family')
          await this.tellFamilyReceived(
            tx,
            context,
            proposal.id,
            tutor,
            times,
            expiresAt,
          );
        else await this.tellStaffApprovalNeeded(tx, context, proposal.id, tutor, times);
        return proposal.id;
      },
      { timeout: 60_000, maxWait: 10_000 },
    );
    return this.proposalVM(orgId, proposalId, false);
  }

  async withdrawByTutor(
    authUserId: string,
    orgId: string,
    rawProposalId: string,
  ): Promise<LessonProposalVM> {
    const proposalId = uuidOf(rawProposalId, 'proposalId');
    const tutor = await this.requireTutorSelf(authUserId, orgId);
    await this.prisma.$transaction(async (tx) => {
      const proposal = await this.lockProposal(tx, orgId, proposalId);
      if (proposal.tutorProfileId !== tutor.tutorProfileId)
        throw new NotFoundException('Proposal not found');
      await this.end(tx, proposal, 'withdrawn', {
        actorKind: 'tutor',
        actorId: tutor.accountId,
        reason: 'Withdrawn by the tutor',
      });
    });
    return this.proposalVM(orgId, proposalId, false);
  }

  // ----------------------------------------------------------------- family

  async familyList(
    authUserId: string,
    orgId: string,
    familyId: string,
  ): Promise<FamilyLessonProposalsVM> {
    await requireGuardianForFamily(this.prisma, { authUserId, orgId, familyId });
    const rows = (await this.readProposals(this.prisma, { orgId, familyId })).filter(
      // Staff decide first, when they must: the family doesn't see it until then.
      (row) => row.status !== 'awaiting_staff' && row.status !== 'withdrawn',
    );
    return { proposals: await this.familyVMs(this.prisma, rows) };
  }

  async accept(
    authUserId: string,
    orgId: string,
    familyId: string,
    rawProposalId: string,
    input: AcceptLessonProposalPayload,
  ): Promise<AcceptLessonProposalResultVM> {
    const proposalId = uuidOf(rawProposalId, 'proposalId');
    const timeIds = [...new Set(Array.isArray(input?.timeIds) ? input.timeIds : [])];
    if (!timeIds.length || timeIds.some((id) => typeof id !== 'string' || !UUID.test(id)))
      throw new BadRequestException('Choose at least one lesson, or decline.');
    if (typeof input.returnPath !== 'string')
      throw new BadRequestException('Invalid returnPath');
    const guardianId = await requireGuardianForFamily(this.prisma, {
      authUserId,
      orgId,
      familyId,
    });

    // ADR-035: PostHog is asked before the transaction; the policy is read in it.
    const cardFeeOn = await cardFeeFlagOn(orgId);
    const attempt = () =>
      this.prisma.$transaction(
        (tx) =>
          this.acceptInTx(tx, {
            orgId,
            familyId,
            proposalId,
            timeIds,
            guardianId,
            cardFeeOn,
          }),
        { timeout: 60_000, maxWait: 10_000 },
      );
    let outcome = await attempt();
    let checkout: CheckoutStartVM | null = null;
    // Twice at most: a payment page that closed is replaced by a new payment once.
    for (let tries = 0; outcome.kind === 'pay' && !checkout && tries < 2; tries += 1) {
      checkout = await this.familyBilling
        .openLinkedPayment(outcome.paymentId, {
          returnPath: input.returnPath,
          ui: input.ui,
          description: 'Extra lessons',
        })
        .catch((error: unknown) => {
          if (isCheckoutClosed(error)) return null;
          throw error;
        });
      if (!checkout) outcome = await attempt();
    }
    if (outcome.kind === 'booked') {
      await this.extraLessons.refreshReminders(orgId, outcome.classroomId);
      return { outcome: 'booked', proposal: await this.familyVM(orgId, proposalId) };
    }
    if (!checkout)
      throw new ConflictException({
        code: 'checkout_closed',
        message: 'The payment page couldn’t be opened. Try again in a moment.',
      });
    const payment = await this.prisma.familyPayment.findUniqueOrThrow({
      where: { id: outcome.paymentId },
      select: { amountMinor: true, cardFeeMinor: true, cardFeeTaxMinor: true },
    });
    return {
      outcome: 'payment_required',
      proposal: await this.familyVM(orgId, proposalId),
      // What the card is charged, card fee and tax included.
      amountMinor: chargedMinor(payment),
      checkout,
    };
  }

  /**
   * Accepts the chosen times, or (while paying) checks the payment: one still open is
   * reopened; one that closed unpaid is replaced by a new one for what is still due.
   */
  private async acceptInTx(
    tx: Tx,
    input: {
      orgId: string;
      familyId: string;
      proposalId: string;
      timeIds: readonly string[];
      guardianId: string;
      cardFeeOn: boolean;
    },
  ): Promise<
    { kind: 'pay'; paymentId: string } | { kind: 'booked'; classroomId: string }
  > {
    const { orgId, familyId, proposalId, timeIds, guardianId, cardFeeOn } = input;
    const proposal = await this.lockProposal(tx, orgId, proposalId);
    if (proposal.familyId !== familyId) throw new NotFoundException('Proposal not found');
    const now = this.now();
    const context = await readClassroomContext(tx, orgId, proposal.enrollmentId);
    if (proposal.status === 'awaiting_payment' && proposal.paymentId) {
      const payment = await tx.familyPayment.findUnique({
        where: { id: proposal.paymentId },
        select: { status: true },
      });
      if (payment?.status === 'open')
        return { kind: 'pay', paymentId: proposal.paymentId };
      if (payment?.status === 'paid')
        throw new ConflictException({
          code: 'checkout_closed',
          message: 'This payment was just completed. Refresh to see the lessons.',
        });
      // Closed unpaid: the chosen times are still held; ask again for what's due.
      const chosen = (await this.readTimes(tx, orgId, [proposalId])).filter(
        (time) => time.status === 'chosen',
      );
      return this.chargeOrBook(tx, proposal, context, {
        guardianId,
        timeIds: chosen.map((time) => time.timeId),
        prices: new Map(
          chosen.map((time) => [time.timeId, Number(time.priceMinor ?? 0)]),
        ),
        now,
        cardFeeOn,
      });
    }
    if (proposal.status !== 'awaiting_family')
      throw new ConflictException(this.notWaiting(proposal.status));
    if (proposal.expiresAt.getTime() <= now.getTime())
      throw new ConflictException(this.notWaiting('expired'));
    const times = await this.readTimes(tx, orgId, [proposalId]);
    const waiting = times.filter((time) => time.status === 'proposed');
    if (timeIds.some((id) => !waiting.some((time) => time.timeId === id)))
      throw new ConflictException('Choose from the lessons shown.');
    // Price what was chosen now, then free the rest at once.
    const prices = await this.priceTimes(
      tx,
      context,
      waiting.filter((time) => timeIds.includes(time.timeId)),
      now,
    );
    for (const time of waiting) {
      const chosen = timeIds.includes(time.timeId);
      await tx.tutoringLessonProposalTime.update({
        where: { id: time.timeId },
        data: chosen
          ? { status: 'chosen', priceMinor: BigInt(prices.get(time.timeId) ?? 0) }
          : { status: 'released' },
      });
    }
    await tx.tutoringLessonProposal.update({
      where: { id: proposalId },
      data: { decidedByAccountId: guardianId, decidedAt: now },
    });
    return this.chargeOrBook(tx, proposal, context, {
      guardianId,
      timeIds,
      prices,
      now,
      cardFeeOn,
    });
  }

  /** Books the chosen times when nothing is due today; otherwise asks for the payment. */
  private async chargeOrBook(
    tx: Tx,
    proposal: ProposalRow,
    context: ClassroomContext,
    input: {
      guardianId: string;
      timeIds: readonly string[];
      prices: ReadonlyMap<string, number>;
      now: Date;
      /** Whether `enable-family-card-fee` is on, asked before the transaction. */
      cardFeeOn?: boolean;
    },
  ): Promise<
    { kind: 'pay'; paymentId: string } | { kind: 'booked'; classroomId: string }
  > {
    const { guardianId, timeIds, prices, now } = input;
    const credit = context.billingAccountId
      ? await readBalances(tx, context.billingAccountId)
      : null;
    const { todayMinor } = lessonProposalToPay({
      times: timeIds.map((id) => ({ priceMinor: prices.get(id) ?? 0 })),
      creditAvailableMinor: credit ? credit.paid_available + credit.promo_available : 0,
      paymentOption: context.booked,
      paysOnAcceptance: this.paysOnAcceptance(proposal, context),
    });
    const audit = {
      orgId: proposal.orgId,
      actorKind: 'guardian' as const,
      actorId: guardianId,
      action: 'lesson_proposal_accepted',
      targetId: proposal.enrollmentId,
      requestSource: REQUEST_SOURCE,
      beforeValues: { status: proposal.status, paymentId: proposal.paymentId },
    };
    if (todayMinor > 0) {
      const { paymentId } = await this.familyBilling.createLinkedCreditPayment(tx, {
        orgId: proposal.orgId,
        familyId: proposal.familyId,
        currency: context.currency,
        payerAccountId: guardianId,
        amountMinor: todayMinor,
        cardFee: input.cardFeeOn
          ? await readCardFeePolicyIgnoringFlag(tx, proposal.orgId, context.currency, now)
          : null,
        // Each payment for the proposal is its own: a replacement follows the last.
        purpose: `lesson-proposal:${proposal.proposalId}:${proposal.paymentId ?? 'first'}`,
      });
      await tx.tutoringLessonProposal.update({
        where: { id: proposal.proposalId },
        data: { status: 'awaiting_payment', paymentId },
      });
      await recordBillingAudit(tx, {
        ...audit,
        reason: 'Extra lessons accepted; waiting for payment',
        afterValues: {
          proposalId: proposal.proposalId,
          status: 'awaiting_payment',
          timeIds,
          paymentId,
        },
      });
      return { kind: 'pay', paymentId };
    }
    const booked = await this.bookChosen(tx, proposal, context, guardianId, now);
    await recordBillingAudit(tx, {
      ...audit,
      reason: 'Extra lessons accepted',
      afterValues: {
        proposalId: proposal.proposalId,
        status: 'accepted',
        timeIds,
        booked,
      },
    });
    return { kind: 'booked', classroomId: context.classroomId };
  }

  async decline(
    authUserId: string,
    orgId: string,
    familyId: string,
    rawProposalId: string,
    input: { reason?: string | null },
  ): Promise<FamilyLessonProposalVM> {
    const proposalId = uuidOf(rawProposalId, 'proposalId');
    const reason = typeof input?.reason === 'string' ? input.reason.trim() : '';
    if (reason.length > LESSON_PROPOSAL_NOTE_MAX)
      throw new BadRequestException('Keep the reason short.');
    const guardianId = await requireGuardianForFamily(this.prisma, {
      authUserId,
      orgId,
      familyId,
    });
    await this.prisma.$transaction(async (tx) => {
      const proposal = await this.lockProposal(tx, orgId, proposalId);
      if (proposal.familyId !== familyId)
        throw new NotFoundException('Proposal not found');
      if (proposal.status !== 'awaiting_family')
        throw new ConflictException(this.notWaiting(proposal.status));
      await this.end(tx, proposal, 'declined', {
        actorKind: 'guardian',
        actorId: guardianId,
        reason: reason || 'Declined by the family',
        declineReason: reason || null,
      });
    });
    return this.familyVM(orgId, proposalId);
  }

  // ------------------------------------------------------------------ staff

  async staffList(authUserId: string, orgId: string): Promise<StaffLessonProposalsVM> {
    await requireBillingStaff(authUserId, orgId, 'billing.view');
    const rows = await this.readProposals(this.prisma, { orgId });
    const times = await this.readTimes(
      this.prisma,
      orgId,
      rows.map((row) => row.proposalId),
    );
    return {
      proposals: rows.map((row) => ({
        ...this.toVM(row, times, true),
        familyId: row.familyId,
        familyName: row.familyName,
      })),
      canReview: await requireBillingStaff(authUserId, orgId, 'billing.operate').then(
        () => true,
        (error: unknown) => {
          if (error instanceof ForbiddenException) return false;
          throw error;
        },
      ),
    };
  }

  async approve(authUserId: string, orgId: string, rawProposalId: string) {
    const proposalId = uuidOf(rawProposalId, 'proposalId');
    const staffId = await requireBillingStaff(authUserId, orgId, 'billing.operate');
    await this.prisma.$transaction(async (tx) => {
      const proposal = await this.lockProposal(tx, orgId, proposalId);
      if (proposal.status !== 'awaiting_staff')
        throw new ConflictException(this.notWaiting(proposal.status));
      const now = this.now();
      if (proposal.expiresAt.getTime() <= now.getTime())
        throw new ConflictException(this.notWaiting('expired'));
      await tx.tutoringLessonProposal.update({
        where: { id: proposalId },
        data: {
          status: 'awaiting_family',
          reviewedByAccountId: staffId,
          reviewedAt: now,
        },
      });
      await recordBillingAudit(tx, {
        orgId,
        actorKind: 'staff',
        actorId: staffId,
        action: 'lesson_proposal_approved',
        targetId: proposal.enrollmentId,
        reason: 'Approved for the family to answer',
        requestSource: REQUEST_SOURCE,
        beforeValues: { status: proposal.status },
        afterValues: { proposalId, status: 'awaiting_family' },
      });
      const context = await readClassroomContext(tx, orgId, proposal.enrollmentId);
      const times = (await this.readTimes(tx, orgId, [proposalId])).filter(
        (time) => time.status === 'proposed',
      );
      await this.tellFamilyReceived(
        tx,
        context,
        proposalId,
        { displayName: proposal.tutorName },
        times.map((time) => ({ startAt: time.startAt.toISOString() })),
        proposal.expiresAt,
      );
    });
    return this.proposalVM(orgId, proposalId, true);
  }

  async staffDecline(
    authUserId: string,
    orgId: string,
    rawProposalId: string,
    input: { reason?: string | null },
  ) {
    const proposalId = uuidOf(rawProposalId, 'proposalId');
    const reason = typeof input?.reason === 'string' ? input.reason.trim() : '';
    if (!reason || reason.length > LESSON_PROPOSAL_NOTE_MAX)
      throw new BadRequestException('Give the tutor a short reason.');
    const staffId = await requireBillingStaff(authUserId, orgId, 'billing.operate');
    await this.prisma.$transaction(async (tx) => {
      const proposal = await this.lockProposal(tx, orgId, proposalId);
      if (proposal.status !== 'awaiting_staff' && proposal.status !== 'awaiting_family')
        throw new ConflictException(this.notWaiting(proposal.status));
      await this.end(tx, proposal, 'declined', {
        actorKind: 'staff',
        actorId: staffId,
        reason,
        declineReason: reason,
      });
    });
    return this.proposalVM(orgId, proposalId, true);
  }

  // ---------------------------------------------------------------- payment

  /**
   * A proposal's payment was paid: add it to the family's credit, then book the chosen
   * times and reserve that credit, in one transaction. A proposal that ended first
   * leaves the payment as credit (REQ-026). Safe to call any number of times.
   */
  async settlePayment(paymentId: string) {
    const linked = await this.prisma.tutoringLessonProposal.findFirst({
      where: { paymentId },
      select: { id: true, orgId: true },
    });
    if (!linked) return null;
    await this.familyBilling.settle(paymentId);
    const result = await this.prisma.$transaction(
      async (tx) => {
        const proposal = await this.lockProposal(tx, linked.orgId, linked.id);
        if (proposal.status !== 'awaiting_payment' || proposal.paymentId !== paymentId)
          return null;
        const payment = await tx.familyPayment.findUnique({
          where: { id: paymentId },
          select: { settledAt: true },
        });
        // Not credited yet: the sweep comes back.
        if (!payment?.settledAt) return null;
        const context = await readClassroomContext(
          tx,
          linked.orgId,
          proposal.enrollmentId,
        );
        const now = this.now();
        const booked = await this.bookChosen(
          tx,
          proposal,
          context,
          proposal.decidedByAccountId ?? proposal.proposedByAccountId,
          now,
        );
        await recordBillingAudit(tx, {
          orgId: linked.orgId,
          actorKind: 'stripe',
          action: 'lesson_proposal_accepted',
          targetId: proposal.enrollmentId,
          reason: 'Payment received; extra lessons booked',
          requestSource: REQUEST_SOURCE,
          beforeValues: { status: 'awaiting_payment' },
          afterValues: {
            proposalId: proposal.proposalId,
            status: 'accepted',
            booked,
            paymentId,
          },
        });
        return { orgId: linked.orgId, classroomId: context.classroomId };
      },
      { timeout: 60_000, maxWait: 10_000 },
    );
    if (result)
      await this.extraLessons.refreshReminders(result.orgId, result.classroomId);
    return result;
  }

  /** Backstop for paid proposals whose booking didn't run when the payment arrived. */
  async sweepPaid(limit = 25) {
    const due = await this.prisma.$queryRaw<Array<{ paymentId: string }>>`
      select proposal.payment_id as "paymentId"
        from public.tutoring_lesson_proposals proposal
        join public.family_payments payment
          on payment.org_id = proposal.org_id and payment.id = proposal.payment_id
       where proposal.status = 'awaiting_payment' and payment.status = 'paid'
       order by payment.paid_at
       limit ${limit}
    `;
    let booked = 0;
    for (const { paymentId } of due) {
      try {
        if (await this.settlePayment(paymentId)) booked += 1;
      } catch (error) {
        this.logger.error(`Booking paid proposal ${paymentId} failed: ${String(error)}`);
      }
    }
    return { due: due.length, booked };
  }

  // ---------------------------------------------------------------- helpers

  /** Books each chosen time; a time no longer free is released and stays as credit. */
  private async bookChosen(
    tx: Tx,
    proposal: ProposalRow,
    context: ClassroomContext,
    actorAccountId: string,
    now: Date,
  ) {
    await takeBookingLocks(
      tx,
      bookingLockKeys(proposal.orgId, {
        tutorProfileIds: [context.tutorProfileId],
        learnerProfileIds: [context.learnerProfileId],
      }),
    );
    const chosen = (await this.readTimes(tx, proposal.orgId, [proposal.proposalId]))
      .filter((time) => time.status === 'chosen')
      .sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
    let booked = 0;
    for (const time of chosen) {
      // The time's own claim would otherwise block it.
      await tx.$executeRaw`
        update public.booking_occurrence_claims set active = false
         where org_id = ${proposal.orgId}::uuid and proposal_time_id = ${time.timeId}::uuid
           and active
      `;
      try {
        const lesson = await this.extraLessons.bookAccepted(
          tx,
          context,
          {
            startAt: time.startAt,
            actorAccountId,
            operationKey: `lesson-proposal-time:${time.timeId}`,
          },
          now,
        );
        await tx.tutoringLessonProposalTime.update({
          where: { id: time.timeId },
          data: { status: 'booked', extraLessonId: lesson.extraLessonId },
        });
        booked += 1;
      } catch (error) {
        if (!(error instanceof ConflictException)) throw error;
        await tx.tutoringLessonProposalTime.update({
          where: { id: time.timeId },
          data: { status: 'released' },
        });
      }
    }
    await tx.tutoringLessonProposal.update({
      where: { id: proposal.proposalId },
      data: { status: 'accepted', resolvedAt: now },
    });
    const first = chosen[0];
    await enqueueProfileBillingNotice(tx, {
      orgId: proposal.orgId,
      dedupeKey: `billing_notice:lesson_proposal:${proposal.proposalId}:accepted`,
      source: { table: 'tutoring_lesson_proposals', id: proposal.proposalId },
      notice: {
        verb: 'billing.lesson_proposal.accepted',
        recipientProfileIds: [proposal.tutorProfileId],
        amountMinor: null,
        currency: proposal.currency,
        classroomTitle: proposal.classroomTitle,
        classroomId: proposal.classroomId,
        proposalId: proposal.proposalId,
        lessonCount: booked,
        lessonAt: first ? lessonLabel(first.startAt, context.timezone) : null,
        proposalFor: 'tutor',
      },
    });
    return booked;
  }

  /** Ends a waiting proposal; its times are freed by the database in the same statement. */
  private async end(
    tx: Tx,
    proposal: ProposalRow,
    status: 'declined' | 'withdrawn',
    by: {
      actorKind: 'tutor' | 'guardian' | 'staff';
      actorId: string;
      reason: string;
      declineReason?: string | null;
    },
  ) {
    if (!WAITING_PROPOSAL_STATUSES.includes(proposal.status))
      throw new ConflictException(this.notWaiting(proposal.status));
    // Once the family is paying, the payment decides: booked, or kept as credit.
    if (proposal.status === 'awaiting_payment')
      throw new ConflictException('The family is paying for these lessons.');
    const now = this.now();
    await tx.tutoringLessonProposal.update({
      where: { id: proposal.proposalId },
      data: {
        status,
        resolvedAt: now,
        ...(by.actorKind !== 'tutor'
          ? { decidedByAccountId: by.actorId, decidedAt: now }
          : {}),
        ...(by.declineReason ? { declineReason: by.declineReason } : {}),
      },
    });
    await recordBillingAudit(tx, {
      orgId: proposal.orgId,
      actorKind: by.actorKind,
      actorId: by.actorId,
      action:
        status === 'declined' ? 'lesson_proposal_declined' : 'lesson_proposal_withdrawn',
      targetId: proposal.enrollmentId,
      reason: by.reason,
      requestSource: REQUEST_SOURCE,
      beforeValues: { status: proposal.status },
      afterValues: { proposalId: proposal.proposalId, status },
    });
    if (status === 'declined')
      await enqueueProfileBillingNotice(tx, {
        orgId: proposal.orgId,
        dedupeKey: `billing_notice:lesson_proposal:${proposal.proposalId}:declined`,
        source: { table: 'tutoring_lesson_proposals', id: proposal.proposalId },
        notice: {
          verb: 'billing.lesson_proposal.declined',
          recipientProfileIds: [proposal.tutorProfileId],
          amountMinor: null,
          currency: proposal.currency,
          classroomTitle: proposal.classroomTitle,
          classroomId: proposal.classroomId,
          proposalId: proposal.proposalId,
          declineReason: by.declineReason ?? null,
          proposalFor: 'tutor',
        },
      });
    // The family had been asked: tell them it's off.
    else if (proposal.status !== 'awaiting_staff')
      await enqueueBillingNotice(tx, {
        orgId: proposal.orgId,
        dedupeKey: `billing_notice:lesson_proposal:${proposal.proposalId}:withdrawn`,
        familyId: proposal.familyId,
        verb: 'billing.lesson_proposal.withdrawn',
        amountMinor: null,
        currency: proposal.currency,
        classroomTitle: proposal.classroomTitle,
        classroomId: proposal.classroomId,
        proposalId: proposal.proposalId,
      });
  }

  private async tellFamilyReceived(
    tx: Tx,
    context: ClassroomContext,
    proposalId: string,
    tutor: Pick<Tutor, 'displayName'>,
    times: Array<{ startAt: string }>,
    expiresAt: Date,
  ) {
    await enqueueBillingNotice(tx, {
      orgId: context.orgId,
      dedupeKey: `billing_notice:lesson_proposal:${proposalId}:received`,
      familyId: context.familyId,
      verb: 'billing.lesson_proposal.received',
      amountMinor: null,
      currency: context.currency,
      classroomTitle: context.classroomTitle,
      classroomId: context.classroomId,
      tutorName: tutor.displayName,
      proposalId,
      lessonCount: times.length,
      lessonAt: times[0]
        ? lessonLabel(new Date(times[0].startAt), context.timezone)
        : null,
      dueDate: lessonLabel(expiresAt, context.timezone),
    });
  }

  private async tellStaffApprovalNeeded(
    tx: Tx,
    context: ClassroomContext,
    proposalId: string,
    tutor: Tutor,
    times: Array<{ startAt: string }>,
  ) {
    const recipientProfileIds = await readBillingStaffProfileIds(
      tx,
      context.orgId,
      'billing.operate',
      tutor.accountId,
    );
    await enqueueProfileBillingNotice(tx, {
      orgId: context.orgId,
      dedupeKey: `billing_notice:lesson_proposal:${proposalId}:approval_needed`,
      source: { table: 'tutoring_lesson_proposals', id: proposalId },
      notice: {
        verb: 'billing.lesson_proposal.approval_needed',
        recipientProfileIds,
        amountMinor: null,
        currency: context.currency,
        classroomTitle: context.classroomTitle,
        classroomId: context.classroomId,
        tutorName: tutor.displayName,
        proposalId,
        lessonCount: times.length,
        proposalFor: 'staff',
      },
    });
  }

  /** Holds the time for the tutor and learner; another booking got there first → 409. */
  private async claim(
    tx: Tx,
    context: ClassroomContext,
    timeId: string,
    time: { startAt: string; endAt: string },
  ) {
    try {
      await tx.$executeRaw`
        insert into public.booking_occurrence_claims
          (org_id, proposal_time_id, tutor_profile_id, learner_profile_id, slot)
        values (${context.orgId}::uuid, ${timeId}::uuid, ${context.tutorProfileId}::uuid,
                ${context.learnerProfileId}::uuid,
                tstzrange(${time.startAt}::timestamptz, ${time.endAt}::timestamptz, '[)'))
      `;
    } catch (error) {
      if (/booking_occurrence_claims_(tutor|learner)_overlap/.test(String(error)))
        throw new ConflictException('One of those times was just taken. Choose again.');
      throw error;
    }
  }

  /**
   * When a proposal stops waiting: after the academy's staff hold time, or sooner so the
   * family answers with the class's notice still ahead of the first lesson.
   */
  private async expiryFor(
    tx: Tx,
    context: ClassroomContext,
    firstStart: string,
    now: Date,
  ) {
    const settings = await tx.orgBillingSetting.findFirst({
      where: { orgId: context.orgId, effectiveFrom: { lte: now } },
      orderBy: { effectiveFrom: 'desc' },
      select: { staffHoldHours: true },
    });
    const hold = now.getTime() + (settings?.staffHoldHours ?? 48) * 60 * 60_000;
    const notice = Date.parse(firstStart) - moveNoticeHours(context) * 60 * 60_000;
    const expiresAt = Math.min(hold, notice);
    if (expiresAt - now.getTime() < MIN_ANSWER_MS)
      throw new ConflictException(
        'The first lesson is too soon for the family to answer. Choose a later time.',
      );
    return new Date(expiresAt);
  }

  /** Extra lessons the tutor has added or proposed for this learner, by week. */
  private async weekUse(db: Db, context: ClassroomContext, now: Date) {
    const rows = await db.$queryRaw<Array<{ startAt: Date }>>`
      select extra.start_at as "startAt"
        from public.tutoring_extra_lessons extra
        join public.tutoring_enrollments enrollment
          on enrollment.org_id = extra.org_id and enrollment.id = extra.enrollment_id
       where extra.org_id = ${context.orgId}::uuid and extra.booked_by = 'tutor'
         and enrollment.learner_profile_id = ${context.learnerProfileId}::uuid
         and extra.start_at > ${now}
      union all
      select time.start_at
        from public.tutoring_lesson_proposal_times time
        join public.tutoring_lesson_proposals proposal
          on proposal.org_id = time.org_id and proposal.id = time.proposal_id
        join public.tutoring_enrollments enrollment
          on enrollment.org_id = proposal.org_id and enrollment.id = proposal.enrollment_id
       where time.org_id = ${context.orgId}::uuid
         and time.status in ('proposed', 'chosen')
         and enrollment.learner_profile_id = ${context.learnerProfileId}::uuid
         and time.start_at > ${now}
    `;
    const used = new Map<string, number>();
    for (const row of rows) {
      const week = weekOf(row.startAt.toISOString(), context.timezone);
      used.set(week, (used.get(week) ?? 0) + 1);
    }
    return used;
  }

  private async option(db: Db, context: ClassroomContext, now: Date) {
    const rows = await readTutorOptionRows(db, context.orgId, context.tutorProfileId);
    const target = {
      tutorProfileId: context.tutorProfileId,
      subjectId: context.subjectId,
    };
    return {
      allowed: resolveTutorOption(rows, 'extra_lessons', target, now).enabled,
      settings: resolveExtraLessonsSettings(rows, target, now),
    };
  }

  private paysOnAcceptance(proposal: ProposalRow, context: ClassroomContext) {
    return (
      context.booked === 'pay_after' &&
      (proposal.settings as Partial<ExtraLessonsSettings>).payAfterUpfront === true
    );
  }

  /** What the family pays for each time, as it will be charged. */
  private async priceTimes(
    db: Parameters<typeof readUpcomingCreditLessons>[0],
    context: ClassroomContext,
    times: ReadonlyArray<Pick<TimeRow, 'timeId' | 'startAt' | 'endAt'>>,
    now: Date,
  ) {
    const prices = new Map<string, number>();
    const scheduleId = context.scheduleIds[0];
    if (!times.length || !scheduleId) return prices;
    const sorted = [...times].sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
    // Priced as lessons of the class: any of its schedules ties them to the booking.
    const proposed: OccurrenceLister = async () =>
      sorted.map((time) => ({
        scheduleId,
        occurrenceKey: time.startAt,
        startAt: time.startAt,
        endAt: time.endAt,
      }));
    const priced = await readUpcomingCreditLessons(
      db,
      {
        orgId: context.orgId,
        // No account yet (a pay-after family): nothing is reserved, so match none.
        billingAccountId: context.billingAccountId ?? NO_ACCOUNT,
        familyId: context.familyId,
        currency: context.currency,
        from: sorted[0]!.startAt,
        to: new Date(sorted[sorted.length - 1]!.startAt.getTime() + 1),
        now,
        anyPaymentOption: true,
      },
      proposed,
    );
    for (const time of sorted) {
      const lesson = priced.find(
        (row) =>
          row.enrollmentId === context.enrollmentId &&
          Date.parse(row.startAt) === time.startAt.getTime(),
      );
      if (lesson) prices.set(time.timeId, lesson.priceMinor);
    }
    return prices;
  }

  private notWaiting(status: LessonProposalStatus) {
    switch (status) {
      case 'accepted':
        return 'These lessons were already accepted.';
      case 'declined':
        return 'These lessons were declined.';
      case 'expired':
        return 'This proposal has expired. Ask the tutor for new times.';
      case 'withdrawn':
        return 'This proposal was withdrawn.';
      case 'awaiting_staff':
        return 'The academy is still reviewing this proposal.';
      default:
        return 'This proposal can’t be changed now.';
    }
  }

  private requireTutorSelf(authUserId: string, orgId: string): Promise<Tutor> {
    return requireTutorAccount(this.prisma, authUserId, orgId);
  }

  private async tutorContext(
    db: Db,
    orgId: string,
    rawEnrollmentId: string,
    tutor: Tutor,
  ) {
    const enrollmentId = uuidOf(rawEnrollmentId, 'enrollmentId');
    const context = await readClassroomContext(db, orgId, enrollmentId);
    if (context.tutorProfileId !== tutor.tutorProfileId)
      throw new NotFoundException('Classroom booking not found');
    return context;
  }

  private async lockProposal(tx: Tx, orgId: string, proposalId: string) {
    await tx.$queryRaw`
      select id from public.tutoring_lesson_proposals
       where org_id = ${orgId}::uuid and id = ${proposalId}::uuid for update
    `;
    const [row] = await this.readProposals(tx, { orgId, proposalId });
    if (!row) throw new NotFoundException('Proposal not found');
    return row;
  }

  private readProposals(
    db: Db,
    filter: {
      orgId: string;
      tutorProfileId?: string;
      familyId?: string;
      proposalId?: string;
    },
  ) {
    return db.$queryRaw<ProposalRow[]>`
      select proposal.id as "proposalId", proposal.org_id as "orgId",
             proposal.enrollment_id as "enrollmentId",
             proposal.tutor_profile_id as "tutorProfileId",
             enrollment.classroom_id as "classroomId", space.title as "classroomTitle",
             learner.display_name as "learnerName", tutor.display_name as "tutorName",
             enrollment.billing_family_id as "familyId", family.display_name as "familyName",
             proposal.status, proposal.note, enrollment.payment_option as "paymentOption",
             enrollment.billing_currency as currency, proposal.settings,
             proposal.created_at as "createdAt",
             proposal.expires_at as "expiresAt", proposal.decline_reason as "declineReason",
             proposal.payment_id as "paymentId",
             proposal.decided_by_account_id as "decidedByAccountId",
             proposal.proposed_by_account_id as "proposedByAccountId"
        from public.tutoring_lesson_proposals proposal
        join public.tutoring_enrollments enrollment
          on enrollment.org_id = proposal.org_id and enrollment.id = proposal.enrollment_id
        join public.booking_holds hold
          on hold.org_id = enrollment.org_id and hold.id = enrollment.hold_id
        left join public.learning_spaces space
          on space.org_id = enrollment.org_id and space.id = enrollment.classroom_id
        left join public.profiles learner
          on learner.org_id = enrollment.org_id and learner.id = enrollment.learner_profile_id
        left join public.profiles tutor
          on tutor.org_id = proposal.org_id and tutor.id = proposal.tutor_profile_id
        left join public.families family
          on family.org_id = enrollment.org_id and family.id = enrollment.billing_family_id
       where proposal.org_id = ${filter.orgId}::uuid
         and (${filter.tutorProfileId ?? null}::uuid is null
              or proposal.tutor_profile_id = ${filter.tutorProfileId ?? null}::uuid)
         and (${filter.familyId ?? null}::uuid is null
              or enrollment.billing_family_id = ${filter.familyId ?? null}::uuid)
         and (${filter.proposalId ?? null}::uuid is null
              or proposal.id = ${filter.proposalId ?? null}::uuid)
       order by proposal.created_at desc
       limit ${LIST_LIMIT}
    `;
  }

  private async readTimes(db: Db, orgId: string, proposalIds: readonly string[]) {
    if (!proposalIds.length) return [];
    return db.$queryRaw<TimeRow[]>`
      select id as "timeId", proposal_id as "proposalId", start_at as "startAt",
             end_at as "endAt", status, price_minor as "priceMinor"
        from public.tutoring_lesson_proposal_times
       where org_id = ${orgId}::uuid and proposal_id = any(${[...proposalIds]}::uuid[])
       order by start_at
    `;
  }

  private toVM(
    row: ProposalRow,
    times: readonly TimeRow[],
    prices: boolean,
  ): LessonProposalVM {
    return {
      proposalId: row.proposalId,
      enrollmentId: row.enrollmentId,
      classroomId: row.classroomId,
      classroomTitle: row.classroomTitle,
      learnerName: row.learnerName,
      tutorName: row.tutorName,
      status: row.status,
      note: row.note,
      paymentOption: row.paymentOption,
      currency: row.currency,
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
      declineReason: row.declineReason,
      times: times
        .filter((time) => time.proposalId === row.proposalId)
        .map((time) => ({
          timeId: time.timeId,
          startAt: time.startAt.toISOString(),
          endAt: time.endAt.toISOString(),
          status: time.status,
          priceMinor: prices && time.priceMinor != null ? Number(time.priceMinor) : null,
        })),
    };
  }

  private async proposalVM(orgId: string, proposalId: string, prices: boolean) {
    const [row] = await this.readProposals(this.prisma, { orgId, proposalId });
    if (!row) throw new NotFoundException('Proposal not found');
    return this.toVM(row, await this.readTimes(this.prisma, orgId, [proposalId]), prices);
  }

  private async familyVM(orgId: string, proposalId: string) {
    const [row] = await this.readProposals(this.prisma, { orgId, proposalId });
    if (!row) throw new NotFoundException('Proposal not found');
    const [vm] = await this.familyVMs(this.prisma, [row]);
    return vm!;
  }

  /** With prices: what each waiting time costs now, and the family's credit toward it. */
  private async familyVMs(
    db: PrismaService,
    rows: readonly ProposalRow[],
  ): Promise<FamilyLessonProposalVM[]> {
    if (!rows.length) return [];
    const orgId = rows[0]!.orgId;
    const times = await this.readTimes(
      db,
      orgId,
      rows.map((row) => row.proposalId),
    );
    const now = this.now();
    const credit = new Map<string, number>();
    const result: FamilyLessonProposalVM[] = [];
    for (const row of rows) {
      const vm = this.toVM(row, times, true);
      let context: ClassroomContext | null = null;
      try {
        context = await readClassroomContext(db, orgId, row.enrollmentId);
      } catch (error) {
        if (!(error instanceof NotFoundException)) throw error;
      }
      if (context && row.status === 'awaiting_family') {
        const waiting = times.filter(
          (time) => time.proposalId === row.proposalId && time.status === 'proposed',
        );
        const prices = await this.priceTimes(db, context, waiting, now);
        vm.times = vm.times.map((time) =>
          prices.has(time.timeId)
            ? { ...time, priceMinor: prices.get(time.timeId)! }
            : time,
        );
      }
      const accountId = context?.billingAccountId;
      if (accountId && !credit.has(accountId)) {
        const balances = await readBalances(db, accountId);
        credit.set(accountId, balances.paid_available + balances.promo_available);
      }
      result.push({
        ...vm,
        creditAvailableMinor: accountId ? (credit.get(accountId) ?? 0) : 0,
        paysOnAcceptance: context ? this.paysOnAcceptance(row, context) : false,
        canAnswer:
          (row.status === 'awaiting_family' && row.expiresAt.getTime() > now.getTime()) ||
          row.status === 'awaiting_payment',
      });
    }
    return result;
  }
}
