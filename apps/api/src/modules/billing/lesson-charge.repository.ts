import type { Prisma, PrismaClient } from '@prisma/client';
import {
  ensureBillingAccount,
  postLedgerOperation,
  readBalances,
  readLessonReservation,
  type LedgerActor,
} from './credit-ledger.repository';
import type { LedgerOperation } from './credit-ledger';
import { enqueueBillingNotice } from './billing-notice-event';
import {
  chargeFingerprint,
  chargeTargetOf,
  lessonChargeKey,
  planCreditSettlement,
  type ChargeTarget,
  chargeTotalMinor,
} from './lesson-charge-plan';
import type { LessonEvaluation } from './lesson-charge.reader';
import { refreshDraftLessonLines } from './draft-bill-refresh';
import { recordLessonCoverUp, resolvePayTiming } from './tutor-pay.repository';
import { recordBillingAudit } from '@iconicedu/api/modules/audit/billing-audit';

type Tx = Prisma.TransactionClient;

const SYSTEM: LedgerActor = { kind: 'system', id: null };
const REQUEST_SOURCE = 'lesson-outcome-sweep';

export interface AppliedLessonOutcome {
  status: LessonEvaluation['outcome']['status'];
  version: number | null;
  changed: boolean;
}

/**
 * Reverses the credit a charge version used, so the lesson's credit is
 * reserved again exactly as before the charge (plan §1.2, "Reversed").
 */
async function reverseCreditUse(
  tx: Tx,
  input: {
    orgId: string;
    billingAccountId: string;
    enrollmentId: string;
    occurrenceKey: Date;
    version: number;
  },
) {
  const key = lessonChargeKey(
    input.enrollmentId,
    input.occurrenceKey,
    input.version,
    'use',
  );
  const used = await tx.billingLedgerPosting.findUnique({
    where: { orgId_operationKey: { orgId: input.orgId, operationKey: key } },
    select: { id: true },
  });
  if (!used) return;
  await postLedgerOperation(tx, {
    orgId: input.orgId,
    billingAccountId: input.billingAccountId,
    operationKey: `${key}:reversal`,
    reversesPostingId: used.id,
    actor: SYSTEM,
    reason: 'Lesson outcome changed; its credit is reserved again',
    requestSource: REQUEST_SOURCE,
  });
}

async function settleWithCredit(
  tx: Tx,
  input: {
    orgId: string;
    billingAccountId: string;
    version: number;
    target: ChargeTarget;
    lesson: {
      enrollmentId: string;
      occurrenceKey: Date;
      learnerProfileId: string;
      classroomId: string | null;
    };
  },
) {
  const { orgId, billingAccountId, version, target, lesson } = input;
  const reservation = await readLessonReservation(tx, {
    orgId,
    billingAccountId,
    enrollmentId: lesson.enrollmentId,
    occurrenceKey: lesson.occurrenceKey,
  });
  const reservedMinor = reservation.paidMinor + reservation.promoMinor;
  const key = (step: 'release' | 'reserve' | 'use') =>
    lessonChargeKey(lesson.enrollmentId, lesson.occurrenceKey, version, step);
  const post = (step: 'release' | 'reserve' | 'use', operation: LedgerOperation) =>
    postLedgerOperation(tx, {
      orgId,
      billingAccountId,
      operationKey: key(step),
      operation,
      lesson,
      actor: SYSTEM,
      requestSource: REQUEST_SOURCE,
    });

  if (target.outcome === 'not_billable') {
    if (reservedMinor > 0) await post('release', { type: 'release' });
    return { creditUsedMinor: 0, owedMinor: 0, creditReturnedMinor: reservedMinor };
  }
  const balances = await readBalances(tx, billingAccountId);
  const plan = planCreditSettlement({
    priceMinor: chargeTotalMinor(target.price),
    reservedMinor,
    availableMinor: balances.paid_available + balances.promo_available,
  });
  if (plan.release) await post('release', { type: 'release' });
  if (plan.reserveMinor > 0)
    await post('reserve', { type: 'reservation', amountMinor: plan.reserveMinor });
  if (plan.use) await post('use', { type: 'use' });
  return {
    creditUsedMinor: plan.creditUsedMinor,
    owedMinor: plan.owedMinor,
    creditReturnedMinor: 0,
  };
}

/**
 * ADR-045 §2: a past lesson paid from the family's credit goes on their next lessons bill
 * when that credit has run out, so it never becomes money owed at the door. Once a lesson
 * is on the bill it stays there: credit added later comes off the bill itself.
 */
async function pastLessonOption(
  tx: Tx,
  { scope, enrollment }: LessonEvaluation,
  target: ChargeTarget | null,
  standing: {
    paymentOption: string;
    billingAccountId: string;
    creditUsedMinor: bigint;
  } | null,
): Promise<LessonEvaluation['enrollment']['paymentOption']> {
  if (enrollment.paymentOption !== 'lesson_credit' || target?.outcome !== 'billable')
    return enrollment.paymentOption;
  if (standing?.paymentOption === 'pay_after') return 'pay_after';
  const account = await ensureBillingAccount(tx, {
    orgId: scope.orgId,
    familyId: enrollment.billingFamilyId,
    currency: enrollment.currency,
  });
  // Locked first, so two lessons can't both count the last of the credit.
  await tx.$queryRaw`
    select id from public.family_billing_accounts
     where org_id = ${scope.orgId}::uuid and id = ${account.id}::uuid for update
  `;
  const balances = await readBalances(tx, account.id);
  const reserved = await readLessonReservation(tx, {
    orgId: scope.orgId,
    billingAccountId: account.id,
    enrollmentId: scope.enrollmentId,
    occurrenceKey: scope.occurrenceKey,
  });
  const alreadyUsed =
    standing?.billingAccountId === account.id ? Number(standing.creditUsedMinor) : 0;
  const usable =
    balances.paid_available +
    balances.promo_available +
    reserved.paidMinor +
    reserved.promoMinor +
    alreadyUsed;
  return usable >= chargeTotalMinor(target.price) ? 'lesson_credit' : 'pay_after';
}

/** Gives back credit held for a lesson that is billed instead. */
async function releaseLessonCredit(
  tx: Tx,
  input: {
    orgId: string;
    billingAccountId: string;
    version: number;
    lesson: Parameters<typeof settleWithCredit>[1]['lesson'];
  },
) {
  const { orgId, billingAccountId, version, lesson } = input;
  const reserved = await readLessonReservation(tx, {
    orgId,
    billingAccountId,
    ...lesson,
  });
  if (reserved.paidMinor + reserved.promoMinor === 0) return;
  await postLedgerOperation(tx, {
    orgId,
    billingAccountId,
    operationKey: lessonChargeKey(
      lesson.enrollmentId,
      lesson.occurrenceKey,
      version,
      'release',
    ),
    operation: { type: 'release' },
    lesson,
    actor: SYSTEM,
    requestSource: REQUEST_SOURCE,
  });
}

/**
 * Applies one evaluated lesson outcome in a single transaction. The lesson's
 * state row is locked, so the sweep and a staff-triggered evaluation never
 * interleave; an unchanged outcome writes nothing. A changed outcome writes a
 * new charge version after reversing the credit the previous one used.
 */
export async function applyLessonEvaluation(
  prisma: Pick<PrismaClient, '$transaction'>,
  evaluation: LessonEvaluation,
  now = new Date(),
): Promise<AppliedLessonOutcome> {
  const { scope } = evaluation;
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`
        insert into public.lesson_billing_states (org_id, enrollment_id, occurrence_key, schedule_id, status)
        values (${scope.orgId}::uuid, ${scope.enrollmentId}::uuid, ${scope.occurrenceKey}::timestamptz,
                ${scope.scheduleId}::uuid, 'waiting')
        on conflict do nothing
      `;
      const [state] = await tx.$queryRaw<Array<{ currentVersion: number | null }>>`
        select current_version as "currentVersion" from public.lesson_billing_states
         where org_id = ${scope.orgId}::uuid and enrollment_id = ${scope.enrollmentId}::uuid
           and occurrence_key = ${scope.occurrenceKey}::timestamptz
         for update
      `;
      const current = state?.currentVersion
        ? await tx.lessonCharge.findUniqueOrThrow({
            where: {
              orgId_enrollmentId_occurrenceKey_version: {
                orgId: scope.orgId,
                enrollmentId: scope.enrollmentId,
                occurrenceKey: scope.occurrenceKey,
                version: state.currentVersion,
              },
            },
          })
        : null;
      const standing = current && current.outcome !== 'reversed' ? current : null;
      const target =
        evaluation.outcome.status === 'not_scheduled'
          ? null
          : chargeTargetOf(evaluation.outcome, evaluation.price);
      const enrollment = evaluation.pastLesson
        ? {
            ...evaluation.enrollment,
            paymentOption: await pastLessonOption(tx, evaluation, target, standing),
          }
        : evaluation.enrollment;
      const fingerprint = target
        ? chargeFingerprint(target, enrollment.paymentOption)
        : 'no-charge';

      const finish = async (version: number | null, changed: boolean) => {
        await tx.lessonBillingState.update({
          where: {
            orgId_enrollmentId_occurrenceKey: {
              orgId: scope.orgId,
              enrollmentId: scope.enrollmentId,
              occurrenceKey: scope.occurrenceKey,
            },
          },
          data: {
            status: evaluation.outcome.status,
            currentVersion: version,
            inputsSeenAt: evaluation.inputsSeenAt,
            evaluatedAt: now,
            nextCheckAt: evaluation.nextCheckAt,
            attempts: 0,
            lastError: null,
          },
        });
        return { status: evaluation.outcome.status, version, changed };
      };

      if (!target && !standing) return finish(current?.version ?? null, false);
      // TASK-015: the fingerprint covers what the lesson costs, not who pays, so
      // a billing-family or currency change is compared separately. A new version moves the
      // lesson (and any draft line) to the family in force on its date.
      if (
        target &&
        standing?.inputsFingerprint === fingerprint &&
        standing.billingFamilyId === enrollment.billingFamilyId &&
        // ADR-035: a currency change moves the lesson to the new account.
        standing.currency === enrollment.currency
      )
        return finish(standing.version, false);

      const account = await ensureBillingAccount(tx, {
        orgId: scope.orgId,
        familyId: enrollment.billingFamilyId,
        currency: enrollment.currency,
      });
      // Lock the account before reading reservations so concurrent postings queue.
      await tx.$queryRaw`
        select id from public.family_billing_accounts
         where org_id = ${scope.orgId}::uuid and id = ${account.id}::uuid for update
      `;
      if (standing?.outcome === 'billable' && standing.paymentOption === 'lesson_credit')
        await reverseCreditUse(tx, {
          orgId: scope.orgId,
          billingAccountId: standing.billingAccountId,
          enrollmentId: scope.enrollmentId,
          occurrenceKey: scope.occurrenceKey,
          version: standing.version,
        });

      const version = (current?.version ?? 0) + 1;
      const lesson = {
        enrollmentId: scope.enrollmentId,
        occurrenceKey: scope.occurrenceKey,
        learnerProfileId: enrollment.learnerProfileId,
        classroomId: enrollment.classroomId,
      };
      const settlement =
        target && enrollment.paymentOption === 'lesson_credit'
          ? await settleWithCredit(tx, {
              orgId: scope.orgId,
              billingAccountId: account.id,
              version,
              target,
              lesson,
            })
          : { creditUsedMinor: 0, owedMinor: 0, creditReturnedMinor: 0 };
      if (evaluation.pastLesson && enrollment.paymentOption === 'pay_after')
        await releaseLessonCredit(tx, {
          orgId: scope.orgId,
          billingAccountId: account.id,
          version,
          lesson,
        });
      if (evaluation.cancelled && settlement.creditReturnedMinor > 0) {
        await enqueueBillingNotice(tx, {
          orgId: scope.orgId,
          familyId: enrollment.billingFamilyId,
          verb: 'billing.lesson.credit_returned',
          dedupeKey: `billing_notice:${lessonChargeKey(scope.enrollmentId, scope.occurrenceKey, version, 'release')}`,
          amountMinor: settlement.creditReturnedMinor,
          currency: enrollment.currency,
          effectiveFrom: evaluation.billingDate,
          classroomId: enrollment.classroomId,
        });
      }

      const billable = target?.outcome === 'billable' ? target : null;
      // TASK-030: the pay timing in force is recorded on the charge.
      const payTiming = await resolvePayTiming(tx, {
        orgId: scope.orgId,
        tutorProfileId: enrollment.tutorProfileId,
        classroomId: enrollment.classroomId,
        billingDate: evaluation.billingDate,
      });
      const charge = await tx.lessonCharge.create({
        data: {
          orgId: scope.orgId,
          enrollmentId: scope.enrollmentId,
          occurrenceKey: scope.occurrenceKey,
          version,
          scheduleId: scope.scheduleId,
          learnerProfileId: enrollment.learnerProfileId,
          tutorProfileId: enrollment.tutorProfileId,
          classroomId: enrollment.classroomId,
          billingFamilyId: enrollment.billingFamilyId,
          billingAccountId: account.id,
          currency: enrollment.currency,
          billingDate: new Date(`${evaluation.billingDate}T00:00:00.000Z`),
          paymentOption: enrollment.paymentOption,
          outcome: target?.outcome ?? 'reversed',
          scheduledMinutes: evaluation.scheduledMinutes,
          chargeMinutes: billable?.chargeMinutes ?? 0,
          coverUpMinutes: billable?.coverUpMinutes ?? 0,
          familyPriceMinor: BigInt(billable?.price.familyPriceMinor ?? 0),
          taxMinor: BigInt(billable?.price.taxMinor ?? 0),
          tutorPayMinor: BigInt(billable?.price.tutorPayMinor ?? 0),
          marginMinor: BigInt(billable?.price.marginMinor ?? 0),
          discountMinor: BigInt(billable?.price.discountMinor ?? 0),
          // ADR-026: pay in the tutor's own currency, at the month's locked rate.
          ...(billable?.price.payCurrency && billable.price.payFxRateId
            ? {
                tutorPayCurrency: billable.price.payCurrency,
                tutorPayLocalMinor: BigInt(billable.price.tutorPayLocalMinor ?? 0),
                payFxRateId: billable.price.payFxRateId,
              }
            : {}),
          // ADR-035: the margin in the academy currency, at the month's locked rate.
          ...(billable?.price.academyCurrency &&
          billable.price.academyFxRateId &&
          billable.price.marginAcademyMinor !== undefined
            ? {
                academyCurrency: billable.price.academyCurrency,
                marginAcademyMinor: BigInt(billable.price.marginAcademyMinor),
                academyFxRateId: billable.price.academyFxRateId,
              }
            : {}),
          pricing: (billable ? evaluation.pricing : {}) as Prisma.InputJsonValue,
          creditUsedMinor: BigInt(settlement.creditUsedMinor),
          owedMinor: BigInt(settlement.owedMinor),
          inputsFingerprint: fingerprint,
          actorKind: 'system',
          payTiming,
        },
        select: { id: true },
      });
      // TASK-030: a short lesson owes a cover-up; a later outcome may cancel it.
      await recordLessonCoverUp(tx, {
        id: charge.id,
        orgId: scope.orgId,
        enrollmentId: scope.enrollmentId,
        occurrenceKey: scope.occurrenceKey,
        tutorProfileId: enrollment.tutorProfileId,
        currency: enrollment.currency,
        billingDate: evaluation.billingDate,
        outcome: target?.outcome ?? 'reversed',
        chargeMinutes: billable?.chargeMinutes ?? 0,
        coverUpMinutes: billable?.coverUpMinutes ?? 0,
        tutorPayMinor: billable?.price.tutorPayMinor ?? 0,
        familyPriceMinor: billable?.price.familyPriceMinor ?? 0,
      });
      // TASK-015: a draft bill that listed the earlier version is recalculated.
      const draftChanges = await refreshDraftLessonLines(tx, {
        orgId: scope.orgId,
        enrollmentId: scope.enrollmentId,
        occurrenceKey: scope.occurrenceKey,
        charge: {
          id: charge.id,
          version,
          billingAccountId: account.id,
          outcome: target?.outcome ?? 'reversed',
          paymentOption: enrollment.paymentOption,
          amountMinor: billable ? chargeTotalMinor(billable.price) : 0,
        },
      });
      await recordBillingAudit(tx, {
        orgId: scope.orgId,
        actorKind: 'system',
        actorId: null,
        action: 'lesson_charge_recorded',
        targetId: charge.id,
        reason: target
          ? `Lesson ${target.outcome.replace('_', ' ')}`
          : 'Lesson outcome no longer final; charge reversed',
        requestSource: REQUEST_SOURCE,
        beforeValues: standing
          ? {
              version: standing.version,
              outcome: standing.outcome,
              familyPriceMinor: Number(standing.familyPriceMinor),
              owedMinor: Number(standing.owedMinor),
            }
          : {},
        afterValues: {
          enrollmentId: scope.enrollmentId,
          occurrenceKey: scope.occurrenceKey.toISOString(),
          version,
          outcome: target?.outcome ?? 'reversed',
          paymentOption: enrollment.paymentOption,
          familyPriceMinor: billable?.price.familyPriceMinor ?? 0,
          tutorPayMinor: billable?.price.tutorPayMinor ?? 0,
          ...settlement,
          ...(draftChanges.length ? { draftBills: draftChanges } : {}),
        },
      });
      return finish(version, true);
    },
    { timeout: 20_000, maxWait: 5_000 },
  );
}

/** Records why a lesson could not be evaluated, for the staff list and the next sweep. */
export async function recordLessonEvaluationFailure(
  prisma: Pick<PrismaClient, '$executeRaw'>,
  scope: { orgId: string; enrollmentId: string; scheduleId: string; occurrenceKey: Date },
  message: string,
  now = new Date(),
) {
  await prisma.$executeRaw`
    insert into public.lesson_billing_states
      (org_id, enrollment_id, occurrence_key, schedule_id, status, evaluated_at, attempts, last_error, next_check_at)
    values (${scope.orgId}::uuid, ${scope.enrollmentId}::uuid, ${scope.occurrenceKey}::timestamptz,
            ${scope.scheduleId}::uuid, 'waiting', ${now}::timestamptz, 1, ${message.slice(0, 500)},
            ${new Date(now.getTime() + 15 * 60_000)}::timestamptz)
    on conflict (org_id, enrollment_id, occurrence_key) do update
      set attempts = public.lesson_billing_states.attempts + 1,
          last_error = excluded.last_error,
          evaluated_at = excluded.evaluated_at,
          -- Back off: retry failing lessons every 15 minutes, not every sweep.
          next_check_at = excluded.next_check_at
  `;
}
