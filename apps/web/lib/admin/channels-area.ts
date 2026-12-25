import { MODERATION_PERMISSIONS } from '@iconicedu/shared-types';

import type { AdminPermissionCheck } from '@iconicedu/web/lib/admin/admin-permissions';

/** Which of the Channels area's safety and support pages are switched on. */
export type ChannelsAreaFlags = {
  /** The support queue. */
  supportQueue?: boolean;
  /** Reported messages. */
  moderation?: boolean;
  /** Community channels: waiting posts, public pages and how it is going. */
  community?: boolean;
  /** The screen for auditing direct and group messages. */
  conversationAudit?: boolean;
};

export type ChannelsAreaPageId =
  | 'support'
  | 'moderation'
  | 'community'
  | 'conversation-audit';

/**
 * The work that happens around conversations, kept in the Channels area beside the channel
 * lists: answering support, handling reports, moderating community channels and auditing
 * direct messages. Each page keeps its own address, flag and permission. The logo menu and
 * the area's side menu both read this list, so they always agree.
 */
export function channelsAreaSafetyPages(
  can: AdminPermissionCheck,
  flags: ChannelsAreaFlags,
): { id: ChannelsAreaPageId; label: string; path: string }[] {
  return [
    ...(flags.supportQueue && can('support.answer')
      ? [{ id: 'support' as const, label: 'Support queue', path: 'support' }]
      : []),
    ...(flags.moderation && MODERATION_PERMISSIONS.some((key) => can(key))
      ? [{ id: 'moderation' as const, label: 'Reported messages', path: 'moderation' }]
      : []),
    ...(flags.community && can('community.moderate')
      ? [{ id: 'community' as const, label: 'Community', path: 'community' }]
      : []),
    ...(flags.conversationAudit && can('messages.audit')
      ? [
          {
            id: 'conversation-audit' as const,
            label: 'Audit direct messages',
            path: 'settings/conversation-audit',
          },
        ]
      : []),
  ];
}

/** Every page of the Channels area besides the channel lists, for keeping its menu entry lit. */
export const CHANNELS_AREA_OTHER_PATHS = [
  'support',
  'moderation',
  'community',
  'settings/conversation-audit',
] as const;
