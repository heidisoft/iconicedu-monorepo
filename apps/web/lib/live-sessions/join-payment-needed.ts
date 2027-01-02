import type { JoinCoverageVM } from '@iconicedu/shared-types';
import { toast } from '@iconicedu/ui-web';
import { ApiHttpError } from '@iconicedu/web/lib/api/http-client';

/**
 * TASK-032 (REQ-021): the API refuses a learner's join with 402
 * `payment_needed` when a lesson-credit lesson is not paid for and the unpaid
 * allowance is used up. Only classrooms booked through tutoring booking are
 * checked, so this never fires while that feature is off.
 */
export function joinCoverageFromError(error: unknown): JoinCoverageVM | null {
  if (!(error instanceof ApiHttpError) || error.status !== 402) return null;
  const body = error.body as { code?: string; coverage?: JoinCoverageVM } | undefined;
  return body?.code === 'payment_needed' && body.coverage ? body.coverage : null;
}

/** The family's Billing page, where a guardian adds credit. */
export function billingHrefFor(coverage: JoinCoverageVM, orgSlug: string) {
  const family = coverage.familyId
    ? `?family=${encodeURIComponent(coverage.familyId)}`
    : '';
  return `/${encodeURIComponent(orgSlug)}/billing${family}`;
}

function currentOrgSlug() {
  return typeof window === 'undefined'
    ? ''
    : (window.location.pathname.split('/')[1] ?? '');
}

export function showPaymentNeeded(
  coverage: JoinCoverageVM,
  orgSlug = currentOrgSlug(),
  navigate: (href: string) => void = (href) => window.location.assign(href),
) {
  toast.error('Credit is needed to join this lesson', {
    description:
      'A parent or guardian can add credit in Billing. The learner can join as soon as it is paid.',
    action: orgSlug
      ? {
          label: 'Add credit',
          onClick: () => navigate(billingHrefFor(coverage, orgSlug)),
        }
      : undefined,
  });
}

/**
 * Runs a join and, when it is refused for payment, tells the user and
 * resolves to null instead of throwing. Other errors are rethrown.
 */
export async function joinOrExplainPayment<T>(
  join: () => Promise<T>,
  orgSlug?: string,
): Promise<T | null> {
  try {
    return await join();
  } catch (error) {
    if (
      error instanceof ApiHttpError &&
      error.status === 403 &&
      (error.body as { code?: string } | undefined)?.code === 'classroom_paused'
    ) {
      toast.error('This classroom is paused', {
        description: 'Contact the academy to resume lessons.',
      });
      return null;
    }
    const coverage = joinCoverageFromError(error);
    if (!coverage) throw error;
    showPaymentNeeded(coverage, orgSlug);
    return null;
  }
}
