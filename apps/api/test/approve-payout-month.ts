import type { TutorEarningsService } from '@iconicedu/api/modules/billing/tutor-earnings.service';

/** Staff look at the tutor's month and approve it, as a payout needs (ADR-044). */
export async function approveMonth(
  earnings: TutorEarningsService,
  orgId: string,
  month: string,
  now?: Date,
) {
  const { reviews } = await earnings.payoutReviews('auth', orgId, month, now);
  for (const { tutorProfileId, currency, fingerprint } of reviews)
    await earnings.approvePayout(
      'auth',
      orgId,
      { tutorProfileId, currency, month, fingerprint },
      now,
    );
  return reviews;
}
