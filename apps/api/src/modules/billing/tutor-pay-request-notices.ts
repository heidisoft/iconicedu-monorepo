import type { Prisma } from '@prisma/client';
import { enqueueProfileBillingNotice } from './billing-notice-event';
import { readBillingStaffProfileIds } from './tutor-rate-notices';

type Db = Pick<Prisma.TransactionClient, '$queryRaw'>;
interface PayRequest {
  id: string;
  tutorProfileId: string;
  currency: string;
  /** Null when only different rates by subject or grade were asked for. */
  hourlyRateMinor: bigint | null;
  needsReview: boolean;
  approvedCurrency: string | null;
  approvedHourlyRateMinor: bigint | null;
  approvedEffectiveMonth: Date | null;
  decisionReason: string | null;
}

const minorOf = (amount: bigint | null) => (amount === null ? null : Number(amount));

/** Tells the staff who can approve it that a tutor's pay request is waiting (ADR-026 step 2c). */
export async function notifyPayRequestSubmitted(
  db: Db,
  orgId: string,
  request: PayRequest,
  submittedByAccountId: string,
) {
  const recipientProfileIds = await readBillingStaffProfileIds(
    db,
    orgId,
    'billing.close',
    submittedByAccountId,
  );
  if (!recipientProfileIds.length) return;
  const [tutor] = await db.$queryRaw<Array<{ name: string | null }>>`
    select display_name as name from public.profiles
     where org_id = ${orgId}::uuid and id = ${request.tutorProfileId}::uuid
  `;
  await enqueueProfileBillingNotice(db, {
    orgId,
    dedupeKey: `tutor_pay_request:${request.id}:submitted`,
    source: { table: 'tutor_pay_requests', id: request.id },
    notice: {
      verb: 'billing.tutor_pay_request.submitted',
      recipientProfileIds,
      amountMinor: minorOf(request.hourlyRateMinor),
      needsReview: request.needsReview,
      currency: request.currency,
      tutorName: tutor?.name ?? null,
    },
  });
}

/** Tells the tutor what staff decided: the pay approved, or why it was declined. */
export async function notifyPayRequestDecided(
  db: Db,
  orgId: string,
  request: PayRequest,
  decision: 'approved' | 'declined',
) {
  const approved = decision === 'approved';
  await enqueueProfileBillingNotice(db, {
    orgId,
    dedupeKey: `tutor_pay_request:${request.id}:${decision}`,
    source: { table: 'tutor_pay_requests', id: request.id },
    notice: {
      verb: `billing.tutor_pay_request.${decision}`,
      recipientProfileIds: [request.tutorProfileId],
      amountMinor: minorOf(
        approved ? request.approvedHourlyRateMinor : request.hourlyRateMinor,
      ),
      currency: approved ? request.approvedCurrency : request.currency,
      effectiveFrom: approved
        ? (request.approvedEffectiveMonth?.toISOString().slice(0, 10) ?? null)
        : null,
      declineReason: approved ? null : request.decisionReason,
    },
  });
}
