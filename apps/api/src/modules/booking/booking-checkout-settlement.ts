import type { Prisma, PrismaClient } from '@prisma/client';
import { enqueueBillingNotice } from '@iconicedu/api/modules/billing/billing-notice-event';
import {
  ensureBillingAccount,
  postLedgerOperation,
  readBalances,
} from '@iconicedu/api/modules/billing/credit-ledger.repository';
import { DEFAULT_NEW_CLASS_NOTICE_DAYS, meetsNewClassNotice } from './booking-notice';
import { toHoldVM } from './booking-holds.service';
import { bookingLockKeys, takeBookingLocks } from './booking-conflict-guard';
import {
  mayUseFirstRecurringLessonFree,
  redeemIntroductoryOffer,
} from './introductory-offer';

export type CheckoutSettlement =
  | {
      outcome: 'confirmed';
      attemptId: string;
      orgId: string;
      enrollmentId: string;
      unreservedLessonCount: number;
      alreadySettled: boolean;
    }
  | { outcome: 'credit_only'; attemptId: string; orgId: string; alreadySettled: boolean };

interface AttemptRow {
  id: string;
  orgId: string;
  holdId: string;
  payerAccountId: string;
  quoteVersion: string;
  currency: string;
  amountMinor: bigint;
  stripePaymentIntentId: string;
  settledAt: Date | null;
  settlementOutcome: 'confirmed' | 'credit_only' | null;
  enrollmentId: string | null;
  unreservedLessonCount: number;
}

/** Why a paid hold can no longer become a booking, or null when it still can. */
export function confirmationBlocker(input: {
  holdStatus: string;
  holdExpiresAt: Date;
  holdQuoteVersion: string;
  attemptQuoteVersion: string;
  paymentOption: string;
  firstLessonAt: string | undefined;
  noticeDays: number;
  tutorTimezone: string;
  now: Date;
  /** A trial hold whose learner had another trial confirmed meanwhile (CON-009). */
  trialTaken?: boolean;
  introductoryOfferTaken?: boolean;
}):
  | 'hold_not_held'
  | 'quote_changed'
  | 'notice_too_short'
  | 'trial_used'
  | 'introductory_offer_used'
  | null {
  if (
    input.holdStatus !== 'held' ||
    input.holdExpiresAt <= input.now ||
    input.paymentOption !== 'lesson_credit'
  )
    return 'hold_not_held';
  if (input.holdQuoteVersion !== input.attemptQuoteVersion) return 'quote_changed';
  if (input.trialTaken) return 'trial_used';
  if (input.introductoryOfferTaken) return 'introductory_offer_used';
  if (
    !input.firstLessonAt ||
    !meetsNewClassNotice(
      input.firstLessonAt,
      input.now,
      input.noticeDays,
      input.tutorTimezone,
    )
  )
    return 'notice_too_short';
  return null;
}

function settledResult(row: AttemptRow): CheckoutSettlement {
  return row.settlementOutcome === 'confirmed' && row.enrollmentId
    ? {
        outcome: 'confirmed',
        attemptId: row.id,
        orgId: row.orgId,
        enrollmentId: row.enrollmentId,
        unreservedLessonCount: row.unreservedLessonCount,
        alreadySettled: true,
      }
    : {
        outcome: 'credit_only',
        attemptId: row.id,
        orgId: row.orgId,
        alreadySettled: true,
      };
}

/**
 * TASK-006: turns one verified lesson-credit payment into ledger credit and,
 * while the held time is still the family's, a confirmed enrollment with credit
 * reserved for the lessons the payment covers. Runs in one transaction and at
 * most once per attempt: the attempt and hold rows are locked, and every
 * ledger posting has a stable operation key, so the webhook, the sweep and a
 * retry all converge on the same result.
 *
 * A hold that expired, was released or no longer qualifies keeps the money as
 * credit (`credit_only`) for the family to book another time or request a
 * refund; staff see it in the exception queue.
 */
export async function settleVerifiedCheckout(
  prisma: Pick<PrismaClient, '$transaction'>,
  attemptId: string,
  now = new Date(),
): Promise<CheckoutSettlement | null> {
  return prisma.$transaction(
    async (tx) => {
      const [attempt] = await tx.$queryRaw<AttemptRow[]>`
        select id, org_id as "orgId", hold_id as "holdId", payer_account_id as "payerAccountId",
               quote_version as "quoteVersion", currency, amount_minor as "amountMinor",
               stripe_payment_intent_id as "stripePaymentIntentId", settled_at as "settledAt",
               settlement_outcome as "settlementOutcome", enrollment_id as "enrollmentId",
               unreserved_lesson_count as "unreservedLessonCount"
          from public.booking_checkout_attempts
         where id = ${attemptId}::uuid and payment_verified_at is not null
         for update
      `;
      if (!attempt) return null;
      if (attempt.settledAt) return settledResult(attempt);

      const { orgId } = attempt;
      await tx.$queryRaw`
        select id from public.booking_holds
         where org_id = ${orgId}::uuid and id = ${attempt.holdId}::uuid for update
      `;
      const hold = await tx.bookingHold.findUniqueOrThrow({
        where: { id: attempt.holdId },
      });
      await takeBookingLocks(
        tx,
        bookingLockKeys(orgId, {
          tutorProfileIds: [hold.tutorProfileId],
          learnerProfileIds: [hold.learnerProfileId],
        }),
      );
      const account = await ensureBillingAccount(tx, {
        orgId,
        familyId: hold.billingFamilyId,
        currency: attempt.currency,
      });
      const actor = { kind: 'stripe' as const, id: null };
      const purchase = await postLedgerOperation(tx, {
        orgId,
        billingAccountId: account.id,
        operationKey: `booking-checkout:${attempt.id}:purchase`,
        operation: { type: 'purchase', amountMinor: Number(attempt.amountMinor) },
        actor,
        externalReference: attempt.stripePaymentIntentId,
        requestSource: 'stripe-webhook',
      });

      const vm = toHoldVM(hold);
      const policy = (hold.quote as { policy?: { newClassNoticeDays?: number } }).policy;
      const blocker = confirmationBlocker({
        holdStatus: hold.status,
        holdExpiresAt: hold.expiresAt,
        holdQuoteVersion: hold.quoteVersion,
        attemptQuoteVersion: attempt.quoteVersion,
        paymentOption: hold.paymentOption,
        firstLessonAt: vm.lessons[0]?.startAt,
        noticeDays: policy?.newClassNoticeDays ?? DEFAULT_NEW_CLASS_NOTICE_DAYS,
        tutorTimezone: hold.tutorTimezone ?? 'UTC',
        now,
        // Without this the one-trial index would abort settlement and leave
        // the paid money off the ledger; the money is kept as credit instead.
        trialTaken:
          hold.kind === 'trial' &&
          Boolean(
            await tx.tutoringEnrollment.findFirst({
              where: {
                orgId,
                kind: 'trial',
                learnerProfileId: hold.learnerProfileId,
                subjectId: hold.subjectId,
                status: { not: 'withdrawn' },
              },
              select: { id: true },
            }),
          ),
        introductoryOfferTaken:
          Boolean(vm.introductoryOffer) &&
          !(await mayUseFirstRecurringLessonFree(tx, {
            orgId,
            learnerProfileId: hold.learnerProfileId,
            subjectId: hold.subjectId,
          })),
      });

      let enrollmentId: string | null = null;
      let unreservedLessonCount = 0;
      if (blocker) {
        // A held time that no longer qualifies is released now, as pay-after does.
        if (hold.status === 'held')
          await tx.bookingHold.update({
            where: { id: hold.id },
            data: { status: 'expired', resolvedAt: now },
          });
      } else {
        const enrollment = await tx.tutoringEnrollment.create({
          data: {
            orgId,
            holdId: hold.id,
            kind: hold.kind,
            billingFamilyId: hold.billingFamilyId,
            learnerProfileId: hold.learnerProfileId,
            tutorProfileId: hold.tutorProfileId,
            subjectId: hold.subjectId,
            offeringId: hold.offeringId,
            paymentOption: 'lesson_credit',
            firstPurchase: hold.firstPurchase,
            billingStartDate: new Date(`${vm.lessons[0]!.billingDate}T00:00:00.000Z`),
            policySnapshot: (policy ?? {}) as Prisma.InputJsonValue,
            quote: hold.quote as Prisma.InputJsonValue,
            payingGuardianAccountId: attempt.payerAccountId,
            confirmedByKind: 'stripe',
            confirmedByAccountId: null,
            confirmationMethod: 'credit_payment',
          },
          select: { id: true },
        });
        enrollmentId = enrollment.id;
        await redeemIntroductoryOffer(tx, {
          orgId,
          learnerProfileId: hold.learnerProfileId,
          subjectId: hold.subjectId,
          tutorProfileId: hold.tutorProfileId,
          enrollmentId,
          offer: vm.introductoryOffer ?? null,
        });
        await tx.bookingHold.update({
          where: { id: hold.id },
          data: { status: 'confirmed', resolvedAt: now },
        });
        const option = vm.firstPurchaseOptions.find(
          (quote) => quote.option === vm.selectedFirstPurchase,
        );
        const covered = new Set(option?.coveredLessonStarts ?? []);
        for (const lesson of vm.lessons.filter((item) => covered.has(item.startAt))) {
          if (lesson.priceMinor === 0) continue;
          const balances = await readBalances(tx, account.id);
          if (balances.paid_available + balances.promo_available < lesson.priceMinor) {
            unreservedLessonCount += 1;
            continue;
          }
          await postLedgerOperation(tx, {
            orgId,
            billingAccountId: account.id,
            operationKey: `booking-checkout:${attempt.id}:reserve:${lesson.startAt}`,
            operation: { type: 'reservation', amountMinor: lesson.priceMinor },
            lesson: {
              enrollmentId,
              occurrenceKey: new Date(lesson.startAt),
              learnerProfileId: hold.learnerProfileId,
            },
            actor,
            requestSource: 'stripe-webhook',
          });
        }
      }

      const outcome = enrollmentId ? 'confirmed' : 'credit_only';
      // TASK-025: the booking receipt commits with the settlement. Kept-as-credit
      // payments get one too: the money arrived either way.
      await enqueueBillingNotice(tx, {
        orgId,
        familyId: hold.billingFamilyId,
        verb: 'billing.payment.received',
        dedupeKey: `billing_notice:checkout:${attempt.id}:received`,
        amountMinor: Number(attempt.amountMinor),
        currency: attempt.currency,
      });
      await tx.bookingCheckoutAttempt.update({
        where: { id: attempt.id },
        data: {
          settledAt: now,
          settlementOutcome: outcome,
          enrollmentId,
          purchasePostingId: purchase.postingId,
          unreservedLessonCount,
          settlementLastError: null,
        },
      });
      await tx.billingAuditEvent.create({
        data: {
          orgId,
          actorKind: 'stripe',
          actorId: null,
          action: 'booking_checkout_settled',
          targetId: attempt.id,
          reason: blocker
            ? `Payment kept as credit: ${blocker.replace(/_/g, ' ')}`
            : 'Payment confirmed the booking',
          requestSource: 'stripe-webhook',
          beforeValues: { holdStatus: hold.status },
          afterValues: {
            outcome,
            enrollmentId,
            amountMinor: Number(attempt.amountMinor),
            currency: attempt.currency,
            unreservedLessonCount,
          },
        },
      });
      return enrollmentId
        ? {
            outcome: 'confirmed',
            attemptId: attempt.id,
            orgId,
            enrollmentId,
            unreservedLessonCount,
            alreadySettled: false,
          }
        : { outcome: 'credit_only', attemptId: attempt.id, orgId, alreadySettled: false };
    },
    { timeout: 20_000, maxWait: 5_000 },
  );
}
