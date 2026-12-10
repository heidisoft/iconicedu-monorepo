import type { ChannelRow } from '@iconicedu/shared-types/rows/channel';

/**
 * The admin Channels list: `GET /admin/channels/:orgId`. Filtering and paging
 * happen in the database; members are loaded for the returned page only.
 */

export const ADMIN_CHANNEL_LIST_PAGE_SIZE = 10;

export const ADMIN_CHANNEL_KIND_FILTERS = ['all', 'channel', 'dm', 'group_dm'] as const;
export type AdminChannelKindFilter = (typeof ADMIN_CHANNEL_KIND_FILTERS)[number];

/** `learning-space` also matches channels whose primary entity is a classroom. */
export const ADMIN_CHANNEL_PURPOSE_FILTERS = [
  'all',
  'learning-space',
  'general',
  'support',
  'announcements',
  'chass-requests',
] as const;
export type AdminChannelPurposeFilter = (typeof ADMIN_CHANNEL_PURPOSE_FILTERS)[number];

export const ADMIN_CHANNEL_STATUS_FILTERS = ['all', 'active', 'archived'] as const;
export type AdminChannelStatusFilter = (typeof ADMIN_CHANNEL_STATUS_FILTERS)[number];

/** Query string of `GET /admin/channels/:orgId`; omitted filters mean `all`. */
export type AdminChannelListQuery = {
  page?: number;
  search?: string;
  kind?: AdminChannelKindFilter;
  purpose?: AdminChannelPurposeFilter;
  status?: AdminChannelStatusFilter;
  /** Only channels this profile is a member of. */
  participantId?: string;
};

export type AdminChannelParticipantVM = {
  id: string;
  displayName: string;
  kind: string;
  /** Ready to display: uploaded avatars come back signed. */
  avatarUrl: string | null;
  themeKey: string | null;
};

export type AdminChannelListRow = ChannelRow & {
  participantCount: number;
  participantDetails: AdminChannelParticipantVM[];
};

export type AdminChannelListResponse = {
  rows: AdminChannelListRow[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
};
