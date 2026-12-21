import type { MessagesHeaderMenuLink } from '@iconicedu/ui-web';

const EDIT_LABEL_BY_KIND: Record<string, string> = {
  channel: 'Edit channel',
  dm: 'Edit direct message',
  group_dm: 'Edit group message',
};

/**
 * The conversation's ⋯ menu link for staff with `channels.update`: it opens the
 * admin editor for this channel, DM or group DM. The admin page and the API
 * check the permission again.
 */
export function channelMenuLinks(
  orgSlug: string,
  channel: { id: string; kind: string | null | undefined },
  permissions: readonly string[],
): MessagesHeaderMenuLink[] {
  if (!permissions.includes('channels.update')) return [];
  return [
    {
      key: 'edit-channel',
      label: EDIT_LABEL_BY_KIND[channel.kind ?? ''] ?? 'Edit conversation',
      href: `/${orgSlug}/admin/channels/${encodeURIComponent(channel.id)}`,
      icon: 'edit',
    },
  ];
}
