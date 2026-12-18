import type { Prisma } from '@prisma/client';
import { enqueueProfileBillingNotice } from './billing-notice-event';
import { readBillingStaffProfileIds } from './tutor-rate-notices';

type Db = Pick<Prisma.TransactionClient, '$queryRaw'>;
interface PayRequest {
  id: string;
  tutorProfileId: string;
  currency: string;
  hourlyRateMinor: bigint;
  approvedCurrency: string | null;
  approvedHourlyRateMinor: bigint | null;
  approvedEffectiveMonth: Date | null;
  decisionReason: string | null;
}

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
      amountMinor: Number(request.hourlyRateMinor),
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
      amountMinor: Number(
        approved ? (request.approvedHourlyRateMinor ?? 0n) : request.hourlyRateMinor,
      ),
      currency: approved ? request.approvedCurrency : request.currency,
      effectiveFrom: approved
        ? (request.approvedEffectiveMonth?.toISOString().slice(0, 10) ?? null)
        : null,
      declineReason: approved ? null : request.decisionReason,
    },
  });
}
