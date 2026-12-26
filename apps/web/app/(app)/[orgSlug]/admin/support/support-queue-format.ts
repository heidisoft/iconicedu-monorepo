import {
  SUPPORT_CATEGORY_DETAILS,
  SUPPORT_PRIORITY_LABELS,
  SUPPORT_STATUS_LABELS,
  isSupportRequestCategory,
  isSupportRequestPriority,
  isSupportRequestStatus,
  type SupportQueueView,
  type SupportRequestEventVM,
  type SupportRequestVM,
} from '@iconicedu/shared-types';

/** "3d", "5h", "12m": how long ago, compactly. */
export function ageOf(iso: string, now: Date = new Date()): string {
  const minutes = Math.max(
    0,
    Math.floor((now.getTime() - new Date(iso).getTime()) / 60000),
  );
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

/** How long the first reply took, or null before there is one. */
export function firstResponseOf(
  request: Pick<SupportRequestVM, 'createdAt' | 'firstResponseAt'>,
): string | null {
  if (!request.firstResponseAt) return null;
  return ageOf(request.createdAt, new Date(request.firstResponseAt));
}

function valueLabel(kind: SupportRequestEventVM['kind'], value: string | null): string {
  if (!value) return 'nobody';
  if (kind === 'status' && isSupportRequestStatus(value))
    return SUPPORT_STATUS_LABELS[value];
  if (kind === 'category' && isSupportRequestCategory(value)) {
    return SUPPORT_CATEGORY_DETAILS[value].label;
  }
  if (kind === 'priority' && isSupportRequestPriority(value)) {
    return SUPPORT_PRIORITY_LABELS[value];
  }
  return value;
}

/** One line of a request's history. */
export function describeEvent(event: SupportRequestEventVM): string {
  const who = event.actor?.displayName ?? 'Automatically';
  switch (event.kind) {
    case 'created':
      return `${who} asked`;
    case 'continued':
      return `${who} needed more help after it was resolved`;
    case 'assigned':
      return event.toValue
        ? `${who} assigned it to ${event.toValue}`
        : `${who} unassigned it`;
    case 'note':
      return `${who} added a note`;
    case 'status':
      return `${who} marked it ${valueLabel(event.kind, event.toValue)}`;
    case 'category':
      return `${who} filed it under ${valueLabel(event.kind, event.toValue)}`;
    case 'priority':
      return `${who} set the priority to ${valueLabel(event.kind, event.toValue)}`;
  }
}

/** The conversation, opened at the request's thread when it has one. */
export function conversationHref(
  orgSlug: string,
  request: Pick<SupportRequestVM, 'channelId' | 'threadId'>,
): string {
  const base = `/${orgSlug}/c/${request.channelId}`;
  return request.threadId
    ? `${base}?thread=${encodeURIComponent(request.threadId)}`
    : base;
}

/** The queue, on a view. */
export function supportQueueHref(orgSlug: string, view: SupportQueueView): string {
  const base = `/${orgSlug}/admin/support`;
  return view === 'unassigned' ? base : `${base}?view=${view}`;
}

/** One request's page, remembering the view it was opened from. */
export function supportRequestHref(
  orgSlug: string,
  requestId: string,
  view: SupportQueueView,
): string {
  return `/${orgSlug}/admin/support/${encodeURIComponent(requestId)}?from=${view}`;
}

export type SupportQueueFilters = {
  search: string;
  /** A category, or `all`. */
  category: string;
  /** A priority, or `all`. */
  priority: string;
  /** `all`, `me`, `none` (unassigned) or a staff profile id. */
  owner: string;
};

/**
 * The view's requests narrowed by the table's filters. The view already chose
 * them on the server; this only searches and filters what it returned.
 */
export function filterSupportRequests(
  requests: SupportRequestVM[],
  filters: SupportQueueFilters,
  meProfileId: string | null,
): SupportRequestVM[] {
  const words = filters.search.trim().toLowerCase();
  return requests.filter((request) => {
    if (filters.category !== 'all' && request.category !== filters.category) return false;
    if (filters.priority !== 'all' && request.priority !== filters.priority) return false;
    const owner = request.assignee?.profileId ?? null;
    if (filters.owner === 'me' && owner !== meProfileId) return false;
    if (filters.owner === 'none' && owner !== null) return false;
    if (!['all', 'me', 'none'].includes(filters.owner) && owner !== filters.owner) {
      return false;
    }
    if (!words) return true;
    return [request.snippet, request.requester.displayName, request.assignee?.displayName]
      .filter(Boolean)
      .some((text) => text!.toLowerCase().includes(words));
  });
}
