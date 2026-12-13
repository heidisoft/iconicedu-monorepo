import type { Prisma } from '@prisma/client';
import type { TutorCancellationTermsValues } from '@iconicedu/shared-types';
import { enqueueProfileBillingNotice } from './billing-notice-event';
import { readBillingStaffProfileIds } from './tutor-rate-notices';

type Db = Pick<Prisma.TransactionClient, '$queryRaw'>;
type Terms = TutorCancellationTermsValues & { id: string; tutorProfileId: string };

/** Tells the staff who can approve them that a tutor's terms are waiting (ADR-020). */
export async function notifyCancellationTermsSubmitted(
  db: Db,
  orgId: string,
  terms: Terms,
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
     where org_id = ${orgId}::uuid and id = ${terms.tutorProfileId}::uuid
  `;
  await enqueue(db, orgId, terms, 'submitted', {
    recipientProfileIds,
    tutorName: tutor?.name ?? null,
  });
}

/** Tells the tutor what staff decided, with the reason when declined. */
export async function notifyCancellationTermsDecided(
  db: Db,
  orgId: string,
  terms: Terms,
  decision: 'approved' | 'declined',
  reason: string,
) {
  await enqueue(db, orgId, terms, decision, {
    recipientProfileIds: [terms.tutorProfileId],
    declineReason: decision === 'declined' ? reason : null,
  });
}

function enqueue(
  db: Db,
  orgId: string,
  terms: Terms,
  step: 'submitted' | 'approved' | 'declined',
  details: {
    recipientProfileIds: string[];
    tutorName?: string | null;
    declineReason?: string | null;
  },
) {
  return enqueueProfileBillingNotice(db, {
    orgId,
    dedupeKey: `cancellation_terms:${terms.id}:${step}`,
    source: { table: 'tutor_cancellation_terms', id: terms.id },
    notice: {
      verb: `billing.cancellation_terms.${step}`,
      amountMinor: null,
      currency: null,
      lateCancelAllowancePerMonth: terms.lateCancelAllowancePerMonth,
      lateMovesCount: terms.lateMovesCount,
      ...details,
    },
  });
}
