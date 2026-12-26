import { File as ExpoFile } from 'expo-file-system';
import type {
  AiAssistEligibilityInput,
  AiAssistEligibilityResult,
  AiRefineDraftInput,
  AiRefineDraftResult,
  AiSuggestedRepliesInput,
  AiSuggestedRepliesResult,
  MessageEditTextInput,
  MessageMentionVM,
  MessageSendFileInput,
  MessageSendFilesInput,
  MessageSendTextInput,
  MessageVM,
} from '@iconicedu/shared-types';
import { apiDelete, apiGet, apiPatch, apiPost, apiPut } from '@/lib/api/http-client';
import { supabase } from '@/lib/supabase/client';

export async function fetchChannelMessages(
  orgId: string,
  channelId: string,
  currentProfileId = '',
  currentAccountId = '',
  limit = 40,
  before?: string,
  /** Newest replies to embed per thread (`thread.previewReplies`); omit for none. */
  threadPreview?: number,
): Promise<MessageVM[]> {
  return apiGet('/messages', {
    orgId,
    channelId,
    profileId: currentProfileId,
    accountId: currentAccountId,
    limit,
    before,
    threadPreview,
  });
}

/**
 * Specific messages of one channel, in the order asked for. Used to refresh
 * only the messages a realtime event touched; ids the viewer can no longer see
 * (or that were deleted) are missing from the result.
 */
export async function fetchMessagesByIds(input: {
  orgId: string;
  channelId: string;
  messageIds: string[];
  profileId?: string;
  accountId?: string;
  threadPreview?: number;
}): Promise<MessageVM[]> {
  if (!input.messageIds.length) return [];
  return apiGet('/messages/by-ids', {
    orgId: input.orgId,
    channelId: input.channelId,
    ids: input.messageIds.join(','),
    profileId: input.profileId ?? '',
    accountId: input.accountId ?? '',
    threadPreview: input.threadPreview,
  });
}

export async function fetchThreadMessages(
  orgId: string,
  channelId: string,
  threadId: string,
  parentMessageId: string,
  currentProfileId = '',
  currentAccountId = '',
  /** Omit for the whole thread; pass a limit (and `before` cursor) to page backwards. */
  page?: { limit: number; before?: string },
): Promise<MessageVM[]> {
  return apiGet('/messages/thread', {
    orgId,
    channelId,
    threadId,
    parentMessageId,
    profileId: currentProfileId,
    accountId: currentAccountId,
    limit: page?.limit,
    before: page?.before,
  });
}

export async function toggleReaction(
  messageId: string,
  accountId: string,
  profileId: string,
  emoji: string,
  orgId: string,
  reactedByMe: boolean,
): Promise<void> {
  if (reactedByMe) {
    await apiDelete('/reactions', { orgId, messageId, emoji, accountId, profileId });
    return;
  }
  await apiPost('/reactions', { orgId, messageId, emoji, accountId, profileId });
}

export async function deleteMessage(
  messageId: string,
  orgId: string,
  profileId: string,
): Promise<void> {
  await apiDelete(`/messages/${messageId}`, { orgId, profileId });
}

export async function fetchChannelReadState(channelId: string, accountId: string) {
  if (!channelId || !accountId) return null;
  return apiGet<{
    channelId: string;
    threadId?: string | null;
    lastReadMessageId: string | null;
    lastReadAt: string | null;
    unreadCount: number;
    isManuallyUnread?: boolean;
    manuallyUnreadFromMessageId?: string | null;
  } | null>(`/channels/${channelId}/read-state`, { accountId });
}

export async function markChannelUnread(input: {
  orgId: string;
  accountId: string;
  profileId: string;
  channelId: string;
  fromMessageId?: string | null;
}): Promise<void> {
  await apiPost(`/channels/${input.channelId}/mark-unread`, input);
}

export async function markChannelReadState(input: {
  orgId: string;
  accountId: string;
  profileId: string;
  channelId: string;
  lastReadMessageId?: string;
}): Promise<number> {
  const response = await apiPost<{ unreadCount?: number }>(
    `/channels/${input.channelId}/read-state`,
    input,
  );
  return response.unreadCount ?? 0;
}

export async function markChannelsReadByIds(input: {
  orgId: string;
  accountId: string;
  profileId: string;
  channelIds: string[];
}): Promise<void> {
  const uniqueChannelIds = [...new Set(input.channelIds.filter(Boolean))];
  if (!uniqueChannelIds.length) return;

  await Promise.all(
    uniqueChannelIds.map((channelId) =>
      markChannelReadState({
        orgId: input.orgId,
        accountId: input.accountId,
        profileId: input.profileId,
        channelId,
      }),
    ),
  );
}

export async function markThreadReadState(input: {
  orgId: string;
  accountId: string;
  profileId: string;
  channelId: string;
  threadId: string;
  lastReadMessageId?: string | null;
}): Promise<number> {
  const response = await apiPost<{ unreadCount?: number }>(
    `/channels/${input.channelId}/read-state`,
    input,
  );
  return response.unreadCount ?? 0;
}

export async function refineDraftWithAi(
  input: AiRefineDraftInput,
): Promise<AiRefineDraftResult> {
  return apiPost('/ai-assist/refine', input);
}

export async function fetchSuggestedReplies(
  input: AiSuggestedRepliesInput,
): Promise<AiSuggestedRepliesResult> {
  return apiPost('/ai-assist/suggested-replies', input);
}

export async function fetchAiAssistEligibility(
  input: AiAssistEligibilityInput,
): Promise<AiAssistEligibilityResult> {
  return apiGet('/ai-assist/eligibility', input);
}

export type SendTextMessageOptions = {
  /** Client-generated idempotency key — see MessageSendTextInput.clientMessageId. */
  clientMessageId?: string;
  mentions?: MessageMentionVM[];
  /** Id of the message this one is quoting — see MessageSendTextInput.replyToMessageId. */
  replyToMessageId?: string | null;
  audienceProfileIds?: string[];
  /** Announcements only: reaches people who muted the channel. */
  urgent?: boolean;
  /** Announcements only: asks people to confirm they've read it. */
  askAcknowledgement?: boolean;
  /** A new question in the support channel only. */
  confidential?: boolean;
};

export async function sendTextMessage(
  channelId: string,
  senderProfileId: string,
  orgId: string,
  text: string,
  threadParentId?: string,
  threadId?: string,
  /** A bare string is shorthand for `{ replyToMessageId: value }`. */
  optionsOrReplyToMessageId?: string | SendTextMessageOptions,
) {
  const content = text.trim();
  if (!content) throw new Error('Message text is required');
  const options: SendTextMessageOptions =
    typeof optionsOrReplyToMessageId === 'string'
      ? { replyToMessageId: optionsOrReplyToMessageId }
      : (optionsOrReplyToMessageId ?? {});
  return apiPost('/messages/text', {
    orgId,
    channelId,
    senderProfileId,
    content,
    threadParentId,
    threadId,
    ...(options.replyToMessageId ? { replyToMessageId: options.replyToMessageId } : {}),
    ...(options.clientMessageId ? { clientMessageId: options.clientMessageId } : {}),
    ...(options.mentions?.length ? { mentions: options.mentions } : {}),
    ...(options.audienceProfileIds?.length
      ? { audience: { profileIds: options.audienceProfileIds } }
      : {}),
    ...(options.urgent ? { urgent: true } : {}),
    ...(options.askAcknowledgement ? { askAcknowledgement: true } : {}),
    ...(options.confidential ? { confidential: true } : {}),
  } satisfies MessageSendTextInput);
}

/**
 * PATCH /messages/:id/text — sender-only, text-only, not-deleted, within
 * MESSAGE_EDIT_WINDOW_MINUTES on the server. Throws with the server's error
 * message (via http-client's parseResponse) on rejection, e.g. a stale edit
 * attempt past the window.
 */
export async function editTextMessage(
  messageId: string,
  orgId: string,
  content: string,
  mentions?: MessageMentionVM[],
): Promise<{ id: string }> {
  const trimmed = content.trim();
  if (!trimmed) throw new Error('Message text is required');
  return apiPatch<{ id: string }>(`/messages/${messageId}/text`, {
    orgId,
    messageId,
    content: trimmed,
    ...(mentions?.length ? { mentions } : {}),
  } satisfies MessageEditTextInput);
}

const CHANNEL_FILES_BUCKET = 'channel-files';

function sanitizeStorageFileName(name: string, fallback = 'file') {
  const trimmed = name.trim() || fallback;
  return trimmed.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/-+/g, '-');
}

function buildStorageFileKey(name: string, fallbackExt?: string): string {
  const hasExt = /\.[^./]+$/.test(name);
  const rawExt = hasExt ? name.split('.').pop()?.toLowerCase() : null;
  const ext = rawExt ?? fallbackExt ?? null;
  const timestamp = Date.now();
  const randomSuffix = Math.random().toString(36).slice(2, 10);
  const baseName = sanitizeStorageFileName(name.replace(/\.[^/.]+$/, '')).replace(
    /\.+$/g,
    '',
  );
  return ext
    ? `${timestamp}-${randomSuffix}-${baseName}.${ext}`
    : `${timestamp}-${randomSuffix}-${baseName}`;
}

export function buildMessageStoragePath(
  orgId: string,
  channelId: string,
  profileId: string,
  mimeType: string,
  fileName: string,
): string {
  const kind = mimeType.startsWith('image/')
    ? 'images'
    : mimeType.startsWith('audio/')
      ? 'audio'
      : 'files';
  const fileKey = buildStorageFileKey(fileName);
  return `${orgId}/${channelId}/${kind}/${profileId}/${fileKey}`;
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binaryStr = globalThis.atob(base64);
  const bytes = new Uint8Array(binaryStr.length);
  for (let i = 0; i < binaryStr.length; i++) {
    bytes[i] = binaryStr.charCodeAt(i);
  }
  return bytes;
}

export async function uploadChannelFile(
  localUri: string,
  storagePath: string,
  mimeType: string,
  prereadBase64?: string,
): Promise<void> {
  const data: Uint8Array = prereadBase64
    ? base64ToUint8Array(prereadBase64)
    : await new ExpoFile(localUri).bytes();

  const { error } = await supabase.storage
    .from(CHANNEL_FILES_BUCKET)
    .upload(storagePath, data, { contentType: mimeType, upsert: false });

  if (error) throw error;
}

export type FileAttachmentInput = {
  storagePath: string;
  name: string;
  mimeType: string;
  size?: number;
  durationSeconds?: number;
};

export async function sendFileMessage(
  channelId: string,
  senderProfileId: string,
  orgId: string,
  file: FileAttachmentInput,
  content?: string,
  threadParentId?: string,
  threadId?: string,
  clientMessageId?: string,
  audienceProfileIds?: string[],
  confidential?: boolean,
) {
  const result = await apiPost<{ id: string }>('/messages/file', {
    orgId,
    channelId,
    senderProfileId,
    name: file.name,
    storagePath: file.storagePath,
    mimeType: file.mimeType,
    size: file.size,
    durationSeconds: file.durationSeconds,
    content,
    threadParentId: threadParentId ?? null,
    threadId: threadId ?? null,
    ...(clientMessageId ? { clientMessageId } : {}),
    ...(audienceProfileIds?.length
      ? { audience: { profileIds: audienceProfileIds } }
      : {}),
    ...(confidential ? { confidential: true } : {}),
  } satisfies MessageSendFileInput);

  return { id: result.id };
}

export async function sendFilesMessage(
  channelId: string,
  senderProfileId: string,
  orgId: string,
  files: FileAttachmentInput[],
  content?: string,
  threadParentId?: string,
  threadId?: string,
  clientMessageId?: string,
  audienceProfileIds?: string[],
  confidential?: boolean,
) {
  if (!files.length) throw new Error('No files provided');
  const result = await apiPost<{ id: string }>('/messages/files', {
    orgId,
    channelId,
    senderProfileId,
    assets: files.map((file) => ({
      name: file.name,
      storagePath: file.storagePath,
      mimeType: file.mimeType,
      size: file.size,
    })),
    content,
    threadParentId: threadParentId ?? null,
    threadId: threadId ?? null,
    ...(clientMessageId ? { clientMessageId } : {}),
    ...(audienceProfileIds?.length
      ? { audience: { profileIds: audienceProfileIds } }
      : {}),
    ...(confidential ? { confidential: true } : {}),
  } satisfies MessageSendFilesInput);

  return { id: result.id };
}

// ─── Pinning (issue #264 P2) ────────────────────────────────────────────────

export async function fetchPinnedMessages(input: {
  orgId: string;
  channelId: string;
  profileId: string;
  accountId: string;
}) {
  return apiGet<Array<{ message: MessageVM; pinnedBy: unknown; pinnedAt: string }>>(
    '/message-pins',
    input,
  );
}

export async function toggleMessagePin(input: {
  orgId: string;
  channelId: string;
  messageId: string;
  isPinned: boolean;
  profileId: string;
}): Promise<void> {
  await apiPost('/message-pins', input);
}

// ─── Search (issue #264 P2) ─────────────────────────────────────────────────

export type MessageSearchResult = {
  message: MessageVM;
  matchRanges: Array<{ start: number; end: number }>;
};

export async function searchChannelMessages(input: {
  orgId: string;
  channelId: string;
  query: string;
  profileId: string;
  accountId: string;
  senderProfileId?: string;
  createdAfter?: string;
  createdBefore?: string;
  limit?: number;
}): Promise<MessageSearchResult[]> {
  return apiGet<MessageSearchResult[]>('/message-search', input);
}

// ─── Scheduled send (issue #264 P2) ─────────────────────────────────────────

export type ScheduledMessage = {
  ids: { id: string; orgId: string };
  channelId: string;
  senderProfileId: string;
  content: string;
  mentions?: MessageMentionVM[];
  threadParentId?: string | null;
  threadId?: string | null;
  sendAt: string;
  timezone?: string | null;
  status: 'pending' | 'sent' | 'canceled' | 'failed';
  dispatchedMessageId?: string | null;
  lastError?: string | null;
};

export async function fetchScheduledMessages(input: {
  orgId: string;
  senderProfileId: string;
}): Promise<ScheduledMessage[]> {
  return apiGet<ScheduledMessage[]>('/scheduled-messages', input);
}

export async function scheduleMessage(input: {
  orgId: string;
  channelId: string;
  senderProfileId: string;
  content: string;
  mentions?: MessageMentionVM[];
  threadParentId?: string | null;
  threadId?: string | null;
  sendAt: string;
  timezone?: string | null;
  urgent?: boolean;
  askAcknowledgement?: boolean;
}): Promise<ScheduledMessage> {
  return apiPost<ScheduledMessage>('/scheduled-messages', input);
}

export async function updateScheduledMessage(input: {
  orgId: string;
  id: string;
  content?: string;
  mentions?: MessageMentionVM[];
  sendAt?: string;
  timezone?: string | null;
}): Promise<ScheduledMessage> {
  const { id, ...body } = input;
  return apiPut<ScheduledMessage>(`/scheduled-messages/${id}`, body);
}

export async function cancelScheduledMessage(input: {
  orgId: string;
  id: string;
}): Promise<void> {
  await apiDelete(`/scheduled-messages/${input.id}?orgId=${input.orgId}`);
}

export async function sendScheduledMessageNow(input: {
  orgId: string;
  id: string;
}): Promise<ScheduledMessage> {
  return apiPost<ScheduledMessage>(`/scheduled-messages/${input.id}/send-now`, {
    orgId: input.orgId,
  });
}

export type LinkPreviewMetadata = {
  url: string;
  title: string;
  description?: string;
  imageUrl?: string;
  siteName?: string;
  favicon?: string;
};

export async function fetchLinkPreview(url: string): Promise<LinkPreviewMetadata> {
  return apiGet<LinkPreviewMetadata>('/messages/link-preview', { url });
}
