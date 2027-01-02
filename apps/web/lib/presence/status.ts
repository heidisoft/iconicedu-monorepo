import type { LiveStatusVM, PresenceDisplayStatusVM } from '@iconicedu/shared-types';
import { PRESENCE_AWAY_AFTER_MS } from '@iconicedu/utils';

export type PresenceConnectionStatus = 'online' | 'away' | 'offline';

// Shared with apps/api, which builds presence for activity actors (ADR-038).
export {
  PRESENCE_AWAY_AFTER_MS,
  PRESENCE_OFFLINE_AFTER_MS,
  deriveDisplayStatusFromPresenceRow,
} from '@iconicedu/utils';

export function mapConnectionStatusToLiveStatus(
  status: PresenceConnectionStatus,
): LiveStatusVM {
  if (status === 'online') {
    // DB enum does not include "online"; use an active live_status value.
    return 'in_class';
  }
  if (status === 'away') {
    return 'away';
  }
  return 'offline';
}

export function mapConnectionStatusToDisplayStatus(
  status: PresenceConnectionStatus,
): PresenceDisplayStatusVM {
  if (status === 'online') {
    return 'online';
  }
  if (status === 'away') {
    return 'away';
  }
  return 'offline';
}

export function deriveConnectionStatusFromActivity(input: {
  now?: number;
  lastActivityAt: number;
  hasActiveWindow: boolean;
}): PresenceConnectionStatus {
  const now = input.now ?? Date.now();
  const idleForMs = Math.max(0, now - input.lastActivityAt);
  if (idleForMs >= PRESENCE_AWAY_AFTER_MS) {
    return 'away';
  }
  if (!input.hasActiveWindow) {
    // Keep users online for a grace window; transition to away by idle timer.
    return 'online';
  }
  return 'online';
}
