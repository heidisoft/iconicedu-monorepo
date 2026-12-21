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

/**
 * In the support channel, with the support queue on: staff who answer support get the
 * queue, everyone else their own requests (ADR-028 §9).
 */
export function supportMenuLinks(
  orgSlug: string,
  channel: { purpose: string | null | undefined },
  permissions: readonly string[],
  enabled: boolean,
): MessagesHeaderMenuLink[] {
  if (!enabled || channel.purpose !== 'support') return [];
  return permissions.includes('support.answer')
    ? [
        {
          key: 'support-queue',
          label: 'Support queue',
          href: `/${orgSlug}/admin/support`,
          icon: 'support',
        },
      ]
    : [
        {
          key: 'my-requests',
          label: 'My requests',
          href: `/${orgSlug}/support/requests`,
          icon: 'support',
        },
      ];
}
