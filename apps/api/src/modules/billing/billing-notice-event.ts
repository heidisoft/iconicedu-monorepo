import type { Prisma } from '@prisma/client';
import type { BillingNoticeVerbVM } from '@iconicedu/shared-types';
import { publishActivityEvent } from '@iconicedu/api/lib/activity-feed/activity-publisher';
import { isBillingNoticeVerb } from '@iconicedu/api/lib/activity-feed/definitions/billing-notice-definitions';
import type { SupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

/** The outbox event kind for every family billing notice (TASK-025). */
export const BILLING_NOTICE_EVENT_KIND = 'billing_notice';

/**
 * Version 1 of a `billing_notice` outbox event. The recipients are the guardians
 * who could pay for the family when the notice was written, resolved in the same
 * transaction as the billing change, so a later permission change does not
 * redirect a notice about money that already moved. Add fields, never repurpose.
 */
export interface BillingNoticeEventV1 {
  version: 1;
  verb: BillingNoticeVerbVM;
  familyId: string;
  familyName: string | null;
  recipientProfileIds: string[];
  amountMinor: number | null;
  /** Classroom price changes (#369): the lesson price until `effectiveFrom`. */
  previousAmountMinor?: number | null;
  currency: string | null;
  documentId?: string | null;
  documentNumber?: string | null;
  /** The due date, already a local calendar date (YYYY-MM-DD) in the billing timezone. */
  dueDate?: string | null;
  paymentId?: string | null;
  refundId?: string | null;
  /** Payment option switches (TASK-010). */
  toOption?: string | null;
  effectiveFrom?: string | null;
  classroomTitle?: string | null;
  /**
   * Classroom changes (TASK-016): tutor, time, subject, pause, resume, withdrawal,
   * billing_family. A tutor's payment (TASK-031): recorded or corrected.
   */
  changeKind?: string | null;
  /** A staff-made booking the family finishes (TASK-033). */
  holdId?: string | null;
  /** Tutor earnings statement (TASK-031): the month (YYYY-MM); the tutor is the recipient. */
  earningsMonth?: string | null;
  /** Combined notices (TASK-017, TASK-023): the open items Pay all due preselects. */
  documentIds?: string[];
  /** A family statement's month, as a label ("December 2026"). */
  statementMonth?: string | null;
  /** Coming up: the pay-after lessons so far this month. */
  estimateMinor?: number | null;
  /** Card expiry reminders (REQ-015). */
  cardLast4?: string | null;
  cardExpiry?: string | null;
  /** The classroom Billing highlights. */
  classroomId?: string | null;
  /** Tutor rate requests: who asked, for which subject or classroom, and why staff declined. */
  tutorName?: string | null;
  rateFor?: string | null;
  declineReason?: string | null;
  /** ADR-043 §2: a rate asked for in a currency the academy has no range in. */
  needsReview?: boolean;
  /** Tutor cancellation terms (ADR-020): the terms asked for. */
  lateCancelAllowancePerMonth?: number | null;
  lateMovesCount?: boolean | null;
  /** A saving ending (ADR-024): the offer's label; `effectiveFrom` is the first lesson without it. */
  offerLabel?: string | null;
  /** An extra lesson (ADR-025): when it is, already in the recipient's words. */
  lessonAt?: string | null;
  /** Who booked an extra lesson (ADR-025). */
  bookedBy?: 'family' | 'staff' | null;
  /** A tutor's proposal (ADR-032). */
  proposalId?: string | null;
  lessonCount?: number | null;
  /** Who reads it, for where it links: `tutor`, `staff`, or a family (left out). */
  proposalFor?: 'tutor' | 'staff' | null;
  /** A tutor's new class offer (ADR-032 §7). */
  classOfferId?: string | null;
  /** Who reads it, for where it links: `tutor`, `staff`, or a family (left out). */
  classOfferFor?: 'tutor' | 'staff' | null;
  subjectName?: string | null;
  /** The child the family chose, for the tutor. */
  learnerName?: string | null;
  /** ADR-033: the gift, who reads it (for where it links), who it is from, and the note. */
  giftId?: string | null;
  giftFor?: 'tutor' | 'family' | null;
  fromName?: string | null;
  notePreview?: string | null;
  /** Month-end review, for staff: drafts waiting, and those that need a person. */
  billsToReview?: number | null;
  billsFlagged?: number | null;
}

export type BillingNoticeInput = Omit<
  BillingNoticeEventV1,
  'version' | 'recipientProfileIds' | 'familyName'
> & {
  orgId: string;
  /** Unique per notice: the same key never notifies twice (see enqueueBillingNotice). */
  dedupeKey: string;
};

/**
 * Writes a billing notice to the event outbox inside the caller's transaction,
 * so the notice exists exactly when the billing change does.
 *
 * `enqueue_event_outbox` resets a row that already has the dedupe key back to
 * pending, which would replay the notice. A billing notice must go out once, so
 * this writes nothing when the key is already in the outbox: a retried bill
 * issue or a webhook delivered twice does not email the family twice.
 *
 * Returns false when no guardian can receive it (no billing manager on file) or
 * when it was already written.
 */
export async function enqueueBillingNotice(
  tx: Prisma.TransactionClient,
  input: BillingNoticeInput,
): Promise<boolean> {
  const [existing] = await tx.$queryRaw<Array<{ id: string }>>`
    select id from public.event_outbox
     where org_id = ${input.orgId}::uuid and dedupe_key = ${input.dedupeKey}
     limit 1
  `;
  if (existing) return false;

  const recipients = await tx.$queryRaw<
    Array<{ profileId: string; familyName: string | null }>
  >`
    select distinct profile.id as "profileId", family.display_name as "familyName"
      from public.family_links link
      join public.families family on family.org_id = link.org_id
       and family.id = link.family_id and family.deleted_at is null
      join public.accounts guardian on guardian.org_id = link.org_id
       and guardian.id = link.guardian_account_id and guardian.deleted_at is null
       and guardian.status = 'active'
      join public.profiles profile on profile.org_id = guardian.org_id
       and profile.account_id = guardian.id and profile.kind = 'guardian'
       and profile.deleted_at is null
     where link.org_id = ${input.orgId}::uuid and link.family_id = ${input.familyId}::uuid
       and link.deleted_at is null and link.child_account_id <> guardian.id
       and (link.permissions_scope is null or 'billing' = any(link.permissions_scope))
  `;
  if (recipients.length === 0) return false;

  const { orgId, dedupeKey, ...notice } = input;
  const event: BillingNoticeEventV1 = {
    version: 1,
    ...notice,
    familyName: recipients[0]?.familyName ?? null,
    recipientProfileIds: recipients.map((row) => row.profileId).sort(),
  };
  await tx.$queryRaw`
    select public.enqueue_event_outbox(
      ${orgId}::uuid,
      ${BILLING_NOTICE_EVENT_KIND},
      ${dedupeKey},
      ${JSON.stringify(event)}::jsonb,
      'families',
      ${input.familyId}::uuid,
      ${BILLING_NOTICE_EVENT_KIND}
    )
  `;
  return true;
}

/**
 * A billing notice for named people rather than a family's guardians: a tutor,
 * or staff. Written once per key, like `enqueueBillingNotice`.
 */
export async function enqueueProfileBillingNotice(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  input: {
    orgId: string;
    dedupeKey: string;
    source: { table: string; id: string };
    notice: Omit<BillingNoticeEventV1, 'version' | 'familyId' | 'familyName'>;
  },
): Promise<boolean> {
  if (!input.notice.recipientProfileIds.length) return false;
  const [existing] = await db.$queryRaw<Array<{ id: string }>>`
    select id from public.event_outbox
     where org_id = ${input.orgId}::uuid and dedupe_key = ${input.dedupeKey} limit 1
  `;
  if (existing) return false;
  const event: BillingNoticeEventV1 = {
    version: 1,
    familyId: '',
    familyName: null,
    ...input.notice,
  };
  await db.$queryRaw`
    select public.enqueue_event_outbox(
      ${input.orgId}::uuid,
      ${BILLING_NOTICE_EVENT_KIND},
      ${input.dedupeKey},
      ${JSON.stringify(event)}::jsonb,
      ${input.source.table},
      ${input.source.id}::uuid,
      ${BILLING_NOTICE_EVENT_KIND}
    )
  `;
  return true;
}

/**
 * TASK-025: a failed family payment always emails the family (a mandatory
 * notice). Callers run it in the transaction that marks the payment failed.
 */
export async function notifyPaymentFailed(
  tx: Prisma.TransactionClient,
  input: {
    orgId: string;
    familyId: string;
    paymentId: string;
    amountMinor: number;
    currency: string;
  },
) {
  await enqueueBillingNotice(tx, {
    orgId: input.orgId,
    familyId: input.familyId,
    verb: 'billing.payment.failed',
    dedupeKey: `billing_notice:${input.paymentId}:failed`,
    amountMinor: input.amountMinor,
    currency: input.currency,
    paymentId: input.paymentId,
  });
}

export function parseBillingNoticeEvent(value: unknown): BillingNoticeEventV1 {
  const event = value as Partial<BillingNoticeEventV1> | null;
  if (
    !event ||
    event.version !== 1 ||
    !isBillingNoticeVerb(event.verb) ||
    typeof event.familyId !== 'string' ||
    !Array.isArray(event.recipientProfileIds)
  ) {
    throw new Error('Invalid billing_notice event payload');
  }
  return event as BillingNoticeEventV1;
}

/**
 * Publishes one activity per guardian, in their own scope, so each guardian's
 * inbox, push and email carry it. The dedupe key includes the outbox key, so a
 * re-run of this job (the worker retries on failure) cannot double-notify.
 */
export async function publishBillingNoticeActivity(
  supabase: SupabaseServiceClient,
  orgId: string,
  outboxDedupeKey: string,
  event: BillingNoticeEventV1,
) {
  for (const profileId of event.recipientProfileIds) {
    await publishActivityEvent({
      supabase,
      orgId,
      eventType: event.verb,
      emitterLabel: `billing.${event.verb}`,
      sourceKind: 'system',
      actorProfileId: null,
      scope: { kind: 'user', userId: profileId },
      audienceRules: [{ kind: 'users_only', userIds: [profileId] }],
      payload: {
        familyId: event.familyId,
        familyName: event.familyName,
        amountMinor: event.amountMinor,
        previousAmountMinor: event.previousAmountMinor ?? null,
        currency: event.currency,
        documentId: event.documentId ?? null,
        documentNumber: event.documentNumber ?? null,
        dueDate: event.dueDate ?? null,
        paymentId: event.paymentId ?? null,
        refundId: event.refundId ?? null,
        toOption: event.toOption ?? null,
        effectiveFrom: event.effectiveFrom ?? null,
        classroomTitle: event.classroomTitle ?? null,
        changeKind: event.changeKind ?? null,
        holdId: event.holdId ?? null,
        earningsMonth: event.earningsMonth ?? null,
        documentIds: event.documentIds ?? [],
        statementMonth: event.statementMonth ?? null,
        estimateMinor: event.estimateMinor ?? null,
        cardLast4: event.cardLast4 ?? null,
        cardExpiry: event.cardExpiry ?? null,
        classroomId: event.classroomId ?? null,
        // 'submitted', 'approved' or 'declined': where the notice opens.
        // A pay request (ADR-026 step 2c) opens the same places as a rate request.
        tutorRate: event.verb.startsWith('billing.tutor_rate.')
          ? event.verb.slice('billing.tutor_rate.'.length)
          : event.verb.startsWith('billing.tutor_pay_request.')
            ? event.verb.slice('billing.tutor_pay_request.'.length)
            : null,
        familyCurrency:
          event.verb === 'billing.family_currency.unavailable' ? 'unavailable' : null,
        cancellationTerms: event.verb.startsWith('billing.cancellation_terms.')
          ? event.verb.slice('billing.cancellation_terms.'.length)
          : null,
        lateCancelAllowancePerMonth: event.lateCancelAllowancePerMonth ?? null,
        lateMovesCount: event.lateMovesCount ?? null,
        tutorName: event.tutorName ?? null,
        rateFor: event.rateFor ?? null,
        declineReason: event.declineReason ?? null,
        needsReview: event.needsReview ?? false,
        giftId: event.giftId ?? null,
        giftFor: event.giftFor ?? null,
        fromName: event.fromName ?? null,
        notePreview: event.notePreview ?? null,
        billsToReview: event.billsToReview ?? null,
        billsFlagged: event.billsFlagged ?? null,
      },
      dedupeKey: `${outboxDedupeKey}:${profileId}`,
      throwOnError: true,
      createdBy: null,
    });
  }
}
