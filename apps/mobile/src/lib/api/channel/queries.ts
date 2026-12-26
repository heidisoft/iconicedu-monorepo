import type {
  ChannelAttachmentsVM,
  ConversationAccessVM,
  DirectMessageContact,
} from '@iconicedu/shared-types';
import { apiGet, apiPost, apiPatch } from '@/lib/api/http-client';
import type { NotificationConversationMode } from '@iconicedu/shared-types';
import type { ChannelListItem } from '@/lib/api/types';

export type DirectMessageChannelOpenResult = {
  channelId: string;
  topic: string;
  avatarSeed: string | null;
  avatarUrl: string | null;
  avatarRole: string | null;
  avatarThemeKey: string | null;
  avatarTimezone: string | null;
  avatarCity: string | null;
  avatarCountryCode: string | null;
  avatarCountryName: string | null;
};

export async function fetchDirectMessages(
  orgId: string,
  myProfileId: string,
  myAccountId: string,
): Promise<ChannelListItem[]> {
  return apiGet('/channels/dms', {
    orgId,
    profileId: myProfileId,
    accountId: myAccountId,
  });
}

export async function fetchSupervisedDirectMessages(
  orgId: string,
  guardianAccountId: string,
  guardianProfileId: string,
): Promise<ChannelListItem[]> {
  return apiGet('/channels/supervised-dms', {
    orgId,
    guardianAccountId,
    guardianProfileId,
  });
}

export async function fetchDirectMessageChannelMetaByChannelId(
  orgId: string,
  profileId: string,
  accountId: string,
  channelId: string,
): Promise<ChannelListItem | null> {
  if (!orgId || !profileId || !accountId || !channelId) return null;
  return apiGet(`/channels/${channelId}/dm-meta`, {
    orgId,
    profileId,
    accountId,
  });
}

export async function findDirectMessageChannelForProfiles(
  orgId: string,
  currentProfileId: string,
  targetProfileId: string,
): Promise<DirectMessageChannelOpenResult | null> {
  if (
    !orgId ||
    !currentProfileId ||
    !targetProfileId ||
    currentProfileId === targetProfileId
  ) {
    return null;
  }
  return apiGet('/channels/find-dm', {
    orgId,
    profileId: currentProfileId,
    otherProfileId: targetProfileId,
  });
}

export async function ensureDirectMessageChannelForProfiles(
  orgId: string,
  currentProfileId: string,
  targetProfileId: string,
): Promise<DirectMessageChannelOpenResult | null> {
  if (
    !orgId ||
    !currentProfileId ||
    !targetProfileId ||
    currentProfileId === targetProfileId
  ) {
    return null;
  }
  return apiPost('/channels/ensure-dm', {
    orgId,
    profileId: currentProfileId,
    otherProfileId: targetProfileId,
  });
}

export async function fetchChannels(
  orgId: string,
  accountId: string,
): Promise<ChannelListItem[]> {
  return apiGet('/channels/list', { orgId, accountId });
}

export async function fetchChannelMetaByChannelId(
  orgId: string,
  accountId: string,
  channelId: string,
): Promise<ChannelListItem | null> {
  if (!orgId || !accountId || !channelId) return null;
  return apiGet(`/channels/${channelId}/meta`, {
    orgId,
    accountId,
  });
}

/** What the person may do in this conversation, decided by the API. */
export async function fetchConversationAccess(
  orgId: string,
  channelId: string,
  profileId: string,
): Promise<ConversationAccessVM> {
  return apiGet(`/channels/${channelId}/access`, { orgId, profileId });
}

export async function joinConversation(
  orgId: string,
  channelId: string,
  profileId: string,
  /** A community is joined by agreeing to its rules. */
  agreedToRules = false,
): Promise<ConversationAccessVM> {
  return apiPost(`/channels/${channelId}/join`, {
    orgId,
    profileId,
    ...(agreedToRules ? { agreedToRules } : {}),
  });
}

export async function fetchIsChannelMember(
  orgId: string,
  channelId: string,
  profileId: string,
): Promise<boolean> {
  if (!orgId || !channelId || !profileId) return false;
  const response = await apiGet<{ isMember: boolean }>(
    `/channels/${channelId}/membership`,
    {
      orgId,
      profileId,
    },
  );
  return response.isMember;
}

export type ChannelMemberProfileItem = {
  id: string;
  name: string;
  avatarSeed: string | null;
  avatarUrl?: string | null;
  themeKey: string | null;
  role: string | null;
  accountId: string | null;
  bio: string | null;
  email: string | null;
  timezone: string | null;
};

export async function fetchChannelMembers(
  orgId: string,
  channelId: string,
  profileId: string,
): Promise<ChannelMemberProfileItem[]> {
  if (!orgId || !channelId || !profileId) return [];
  return apiGet(`/channels/${channelId}/members`, {
    orgId,
    profileId,
  });
}

export async function fetchNotificationPreferences(orgId: string, profileId: string) {
  const data = await apiGet<Array<Record<string, unknown>>>('/notification-preferences', {
    orgId,
    profileId,
  });
  return (data ?? []).filter(
    (row) => (row as { pref_key?: string | null }).pref_key !== '__push__',
  );
}

export type ConversationNotificationMode = {
  mode: NotificationConversationMode;
  mutedUntil: string | null;
};

export async function fetchConversationNotificationMode(input: {
  orgId: string;
  profileId: string;
  scopeKind: 'channel' | 'learning_space';
  scopeId: string;
}): Promise<ConversationNotificationMode> {
  return apiGet<ConversationNotificationMode>(
    '/notification-preferences/conversation-mode',
    input,
  );
}

export async function setConversationNotificationMode(input: {
  orgId: string;
  profileId: string;
  scopeKind: 'channel' | 'learning_space';
  scopeId: string;
  mode: NotificationConversationMode;
  mutedUntil?: string | null;
}): Promise<void> {
  await apiPost('/notification-preferences/conversation-mode', input);
}

/** The children linked to the person's own account, from apps/api (ADR-038 5a). */
export async function fetchFamilyLinks(_orgId: string, guardianAccountId: string) {
  return apiGet<Array<Record<string, unknown>>>(
    `/accounts/${guardianAccountId}/family-links`,
  );
}

/** A channel's files and pictures the person may see (ADR-038 5a). */
export async function fetchChannelAttachments(
  orgId: string,
  channelId: string,
  profileId: string,
): Promise<ChannelAttachmentsVM> {
  if (!orgId || !channelId) return { files: [], media: [] };
  return apiGet<ChannelAttachmentsVM>(`/channels/${channelId}/files`, {
    orgId,
    ...(profileId ? { profileId } : {}),
  });
}

export async function fetchProfilesByAccountIds(orgId: string, accountIds: string[]) {
  if (!accountIds.length) return [];
  return apiGet<Array<Record<string, unknown>>>('/profiles/by-account-ids', {
    orgId,
    accountIds: accountIds.join(','),
  });
}

export async function archiveChannel(input: {
  channelId: string;
  orgId: string;
}): Promise<{ archived: boolean }> {
  return apiPatch<{ archived: boolean }>(`/channels/${input.channelId}/archive`, {
    orgId: input.orgId,
  });
}

export function fetchDirectMessageContacts(orgId: string, profileId: string) {
  return apiGet<DirectMessageContact[]>('/channels/dm-contacts', { orgId, profileId });
}
