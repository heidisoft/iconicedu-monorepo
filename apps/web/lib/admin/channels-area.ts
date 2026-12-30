import { MODERATION_PERMISSIONS } from '@iconicedu/shared-types';

import type { AdminPermissionCheck } from '@iconicedu/web/lib/admin/admin-permissions';

export type ChannelsAreaPageId = 'support' | 'moderation' | 'community';

/**
 * The work that happens around conversations, kept in the Channels area beside the channel
 * lists: answering support, handling reports and moderating community channels. Direct and
 * group messages are audited from their own rows in the lists. Each page keeps its own address and permission. The logo menu and
 * the area's side menu both read this list, so they always agree.
 */
export function channelsAreaSafetyPages(
  can: AdminPermissionCheck,
  /** Whether the Community channels add-on is on (ADR-040 §8); unknown shows it. */
  { community = true }: { community?: boolean } = {},
): { id: ChannelsAreaPageId; label: string; path: string }[] {
  return [
    ...(can('support.answer')
      ? [{ id: 'support' as const, label: 'Support queue', path: 'support' }]
      : []),
    ...(MODERATION_PERMISSIONS.some((key) => can(key))
      ? [{ id: 'moderation' as const, label: 'Reported messages', path: 'moderation' }]
      : []),
    ...(community && can('community.moderate')
      ? [{ id: 'community' as const, label: 'Community', path: 'community' }]
      : []),
  ];
}

/** Every page of the Channels area besides the channel lists, for keeping its menu entry lit. */
export const CHANNELS_AREA_OTHER_PATHS = ['support', 'moderation', 'community'] as const;
