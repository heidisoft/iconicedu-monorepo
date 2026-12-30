import {
  Archive,
  Hash,
  LifeBuoy,
  Megaphone,
  MessageCircle,
  MessagesSquare,
  Inbox,
  School,
  UsersRound,
} from 'lucide-react';
import type {
  AdminChannelKindFilter,
  AdminChannelPurposeFilter,
  AdminChannelStatusFilter,
  ChannelKind,
  ChannelPurpose,
} from '@iconicedu/shared-types';

import {
  editorHref,
  resolveListView,
} from '@iconicedu/web/components/admin/admin-list-views';

/**
 * Preset views of the Channels list, opened from dedicated menu pages.
 * A view fixes the type filter; search and the participant filter stay available.
 */
type ChannelViewConfig = {
  label: string;
  title: string;
  description: string;
  kind: AdminChannelKindFilter;
  purpose: AdminChannelPurposeFilter;
  status: AdminChannelStatusFilter;
  icon: typeof Hash;
};

const view = (
  config: Omit<ChannelViewConfig, 'kind' | 'purpose' | 'status'> &
    Partial<Pick<ChannelViewConfig, 'kind' | 'purpose' | 'status'>>,
): ChannelViewConfig => ({ kind: 'all', purpose: 'all', status: 'all', ...config });

export const CHANNEL_VIEWS = {
  all: view({
    label: 'All conversations',
    title: 'Channels',
    description: 'Review and manage all channels across the organisation.',
    icon: MessagesSquare,
  }),
  channels: view({
    label: 'Channels',
    title: 'Channels',
    description: 'Named channels for classes, announcements and groups.',
    kind: 'channel',
    icon: Hash,
  }),
  'group-dms': view({
    label: 'Group messages',
    title: 'Group messages',
    description: 'Private conversations between several people.',
    kind: 'group_dm',
    icon: UsersRound,
  }),
  dms: view({
    label: 'Direct messages',
    title: 'Direct messages',
    description: 'One-to-one conversations.',
    kind: 'dm',
    icon: MessageCircle,
  }),
  classrooms: view({
    label: 'Classroom channels',
    title: 'Classroom channels',
    description: 'The message channel of each classroom.',
    purpose: 'learning-space',
    icon: School,
  }),
  announcements: view({
    label: 'Announcements',
    title: 'Announcements',
    description: 'Channels for academy-wide news and updates.',
    purpose: 'announcements',
    icon: Megaphone,
  }),
  support: view({
    label: 'Support',
    title: 'Support channels',
    description: 'Where families and tutors ask for help.',
    purpose: 'support',
    icon: LifeBuoy,
  }),
  'class-requests': view({
    label: 'Class requests',
    title: 'Class requests',
    description: 'Channels for requesting new classes or changes.',
    purpose: 'chass-requests',
    icon: Inbox,
  }),
  general: view({
    label: 'General',
    title: 'General channels',
    description: 'Everyday channels with no special purpose.',
    purpose: 'general',
    icon: Hash,
  }),
  archived: view({
    label: 'Archived',
    title: 'Archived channels',
    description: 'Channels no longer in use, kept for records.',
    status: 'archived',
    icon: Archive,
  }),
} satisfies Record<string, ChannelViewConfig>;

export type ChannelViewId = keyof typeof CHANNEL_VIEWS;

export const CHANNEL_LIST_VIEW_IDS = ['all'] as const;
export const CHANNEL_TYPE_VIEW_IDS = ['channels', 'group-dms', 'dms'] as const;
export const CHANNEL_PURPOSE_VIEW_IDS = [
  'classrooms',
  'announcements',
  'support',
  'class-requests',
  'general',
] as const;
export const CHANNEL_STATUS_VIEW_IDS = ['archived'] as const;

export function resolveChannelView(value: string | string[] | undefined): ChannelViewId {
  return resolveListView(CHANNEL_VIEWS, value, 'all');
}

const VIEW_BY_KIND: Record<string, ChannelViewId> = {
  channel: 'channels',
  group_dm: 'group-dms',
  dm: 'dms',
};

/**
 * The list the channel editor returns to: the one it was opened from
 * (`?from=`), or the channel's type when the editor was opened by a direct link.
 */
export function channelEditorListView(
  from: string | string[] | undefined,
  kind: string | null | undefined,
): ChannelViewId {
  return resolveListView(CHANNEL_VIEWS, from, (kind && VIEW_BY_KIND[kind]) || 'all');
}

export function channelListHref(orgSlug: string, view: ChannelViewId): string {
  const base = `/${orgSlug}/admin/channels`;
  return view === 'all' ? base : `${base}/${view}`;
}

/**
 * What a channel created from a list starts as: that list's type and purpose.
 * Classroom channels are made with their classroom, so that list starts a general one.
 */
export function channelCreateDefaults(view: ChannelViewId): {
  kind: ChannelKind;
  purpose: ChannelPurpose;
} {
  const { kind, purpose }: ChannelViewConfig = CHANNEL_VIEWS[view];
  return {
    kind: kind === 'all' ? 'channel' : kind,
    purpose: purpose === 'all' || purpose === 'learning-space' ? 'general' : purpose,
  };
}

export function channelEditHref(
  orgSlug: string,
  channelId: string,
  from: ChannelViewId,
): string {
  return editorHref(`/${orgSlug}/admin/channels/${encodeURIComponent(channelId)}`, from);
}

/** Reading any conversation, read only, without being in it; needs `messages.audit`. */
export function channelAuditHref(
  orgSlug: string,
  channelId: string,
  from: ChannelViewId,
): string {
  return editorHref(
    `/${orgSlug}/admin/channels/${encodeURIComponent(channelId)}/audit`,
    from,
  );
}

/** The Channels list's filters: a view's defaults, or what the admin chose. */
export type ChannelListFilters = {
  search: string;
  pageIndex: number;
  typeFilter: string;
  purposeFilter: string;
  statusFilter: string;
  participantFilter: string;
};

/** The filters a view opens with. */
export function channelListDefaults(view: ChannelViewId): ChannelListFilters {
  const preset: ChannelViewConfig = CHANNEL_VIEWS[view];
  return {
    search: '',
    pageIndex: 1,
    typeFilter: preset.kind,
    purposeFilter: preset.purpose,
    statusFilter: preset.status,
    participantFilter: 'all',
  };
}

/**
 * The `apps/api` query for one page of the list. The server builds it for a view's
 * first page and the browser for what the admin chose, so the two always match.
 */
export function channelListQuery(filters: ChannelListFilters): string {
  return new URLSearchParams({
    page: String(filters.pageIndex),
    ...(filters.search ? { search: filters.search } : {}),
    ...(filters.typeFilter !== 'all' ? { kind: filters.typeFilter } : {}),
    ...(filters.purposeFilter !== 'all' ? { purpose: filters.purposeFilter } : {}),
    ...(filters.statusFilter !== 'all' ? { status: filters.statusFilter } : {}),
    ...(filters.participantFilter !== 'all'
      ? { participantId: filters.participantFilter }
      : {}),
  }).toString();
}
