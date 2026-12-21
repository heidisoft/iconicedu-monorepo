import {
  SUPPORT_CATEGORY_DETAILS,
  SUPPORT_PRIORITY_LABELS,
  SUPPORT_STATUS_LABELS,
  isSupportRequestCategory,
  isSupportRequestPriority,
  isSupportRequestStatus,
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
