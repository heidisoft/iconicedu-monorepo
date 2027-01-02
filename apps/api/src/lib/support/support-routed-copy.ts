import {
  SUPPORT_CATEGORY_DETAILS,
  isSupportRequestCategory,
} from '@iconicedu/shared-types';

/**
 * The words of a `support.request.routed` notice (ADR-036 §9): a question moved into a
 * category its team answers. Names the team and the topic, never the question itself.
 */
export function supportRoutedCopy(payload: Record<string, unknown>) {
  const team =
    typeof payload.teamName === 'string' && payload.teamName
      ? payload.teamName
      : 'your team';
  const topic = isSupportRequestCategory(payload.category)
    ? SUPPORT_CATEGORY_DETAILS[payload.category].label
    : 'support';
  const who =
    typeof payload.requesterName === 'string' && payload.requesterName
      ? `${payload.requesterName}’s question`
      : 'A question';
  return {
    title: `A question moved to ${team}`,
    summary: `${who} about ${topic} is now with ${team}, with nobody picked to answer it.`,
  };
}

/** Where the notice leads, on the web. */
export function supportRoutedPath(payload: Record<string, unknown>): string {
  return typeof payload.supportRequestId === 'string'
    ? `/admin/support/${payload.supportRequestId}`
    : '/admin/support?view=unassigned';
}
