import type {
  LiveStatusVM,
  PresenceDisplayStatusVM,
  PresenceVM,
  ProfilePresenceRow,
} from '@iconicedu/shared-types';

/** Shown as away after this long without activity (Slack-like). */
export const PRESENCE_AWAY_AFTER_MS = 10 * 60 * 1000;
/** Shown as offline once presence is this stale. */
export const PRESENCE_OFFLINE_AFTER_MS = 30 * 60 * 1000;

export function deriveDisplayStatusFromPresenceRow(input: {
  now?: number;
  reportedStatus?: PresenceDisplayStatusVM | null;
  lastSeenAt?: string | null;
}): PresenceDisplayStatusVM {
  const now = input.now ?? Date.now();
  const reported = input.reportedStatus ?? null;
  const lastSeenMs = input.lastSeenAt ? new Date(input.lastSeenAt).getTime() : NaN;

  if (Number.isNaN(lastSeenMs)) {
    return reported ?? 'offline';
  }

  const ageMs = Math.max(0, now - lastSeenMs);
  if (ageMs >= PRESENCE_OFFLINE_AFTER_MS) {
    return 'offline';
  }

  if (reported === 'busy' || reported === 'idle') {
    return reported;
  }

  if (ageMs >= PRESENCE_AWAY_AFTER_MS) {
    return 'away';
  }

  return reported ?? 'online';
}

const LIVE_STATUS_SET: ReadonlySet<LiveStatusVM> = new Set([
  'online',
  'in_class',
  'teaching',
  'reviewing_work',
  'busy',
  'away',
  'offline',
]);

const DISPLAY_STATUS_SET: ReadonlySet<PresenceDisplayStatusVM> = new Set([
  'online',
  'idle',
  'busy',
  'away',
  'offline',
]);

const isLiveStatus = (value: string): value is LiveStatusVM =>
  LIVE_STATUS_SET.has(value as LiveStatusVM);

const isDisplayStatus = (value: string): value is PresenceDisplayStatusVM =>
  DISPLAY_STATUS_SET.has(value as PresenceDisplayStatusVM);

export function mapProfilePresenceRowToVM(
  row?: ProfilePresenceRow | null,
): PresenceVM | null {
  if (!row || row.deleted_at) {
    return null;
  }

  const liveStatusRaw = row.live_status?.trim();
  const displayStatusRaw = row.display_status?.trim();
  const rawDisplayStatus =
    displayStatusRaw && isDisplayStatus(displayStatusRaw) ? displayStatusRaw : undefined;
  const displayStatus = deriveDisplayStatusFromPresenceRow({
    reportedStatus: rawDisplayStatus ?? null,
    lastSeenAt: row.last_seen_at ?? null,
  });
  const liveStatus =
    liveStatusRaw && isLiveStatus(liveStatusRaw)
      ? liveStatusRaw
      : displayStatus === 'online'
        ? 'online'
        : displayStatus === 'away'
          ? 'away'
          : 'offline';

  const now = Date.now();
  const expiresAt = row.state_expires_at ?? null;
  const expiresAtMs = expiresAt ? new Date(expiresAt).getTime() : NaN;
  const isStateExpired = !!expiresAt && !Number.isNaN(expiresAtMs) && expiresAtMs <= now;

  return {
    state: {
      text: isStateExpired ? null : row.state_text,
      emoji: isStateExpired ? null : row.state_emoji,
      expiresAt: isStateExpired ? null : expiresAt,
    },
    liveStatus,
    displayStatus,
    lastSeenAt: row.last_seen_at,
    presenceLoaded: row.presence_loaded ?? undefined,
  };
}
