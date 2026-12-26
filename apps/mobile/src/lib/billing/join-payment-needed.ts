import { Alert } from 'react-native';
import { router } from 'expo-router';
import type { JoinCoverageVM } from '@iconicedu/shared-types';
import { ApiError } from '@/lib/api/http-client';
import { formatMinor } from '@/lib/billing/billing-format';

export function isClassroomPaused(error: unknown) {
  return (
    error instanceof ApiError &&
    error.status === 403 &&
    (error.body as { code?: string } | undefined)?.code === 'classroom_paused'
  );
}

export function explainClassroomPaused() {
  Alert.alert('Classroom paused', 'Contact the academy to resume lessons.');
}

/**
 * TASK-032 (REQ-021): the API refuses a learner's join with 402 when an unpaid
 * lesson-credit lesson is past the family's allowance. Returns the coverage
 * from that refusal, or null for any other error.
 */
export function paymentNeededCoverage(error: unknown): JoinCoverageVM | null {
  if (!(error instanceof ApiError) || error.status !== 402) return null;
  const body = error.body as { code?: string; coverage?: JoinCoverageVM } | undefined;
  return body?.code === 'payment_needed' && body.coverage ? body.coverage : null;
}

export function joinPaymentNeededMessage(coverage: JoinCoverageVM) {
  const amount =
    coverage.currency && coverage.amountMinor > 0
      ? formatMinor(coverage.amountMinor, coverage.currency)
      : null;
  return amount
    ? `This lesson needs paying before joining. ${amount} is due. A guardian can pay it in Billing.`
    : 'This lesson needs paying before joining. A guardian can pay it in Billing.';
}

/** Explains the refusal. Callers must not fall back to the classroom's static link. */
export function explainJoinPaymentNeeded(coverage: JoinCoverageVM) {
  Alert.alert('Payment needed to join', joinPaymentNeededMessage(coverage), [
    { text: 'Not now', style: 'cancel' },
    { text: 'Open billing', onPress: () => router.push('/(app)/billing') },
  ]);
}
