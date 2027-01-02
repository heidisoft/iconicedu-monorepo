import type {
  MessageReplyReferenceVM,
  MessageMentionVM,
  MessageStateVM,
  MessageVM,
  RawMessageRow,
  RawSenderProfile,
  ReactionVM,
  ThreadVM,
  UserProfileVM,
} from '@iconicedu/shared-types';

export function buildSenderProfile(
  sender: RawSenderProfile,
  orgId: string,
): UserProfileVM {
  const displayName =
    sender.display_name ??
    ([sender.first_name, sender.last_name].filter(Boolean).join(' ') || 'Unknown');

  return {
    ids: { id: sender.id, orgId, accountId: '' },
    kind: (sender.kind as UserProfileVM['kind'] | null) ?? 'educator',
    profile: {
      displayName,
      avatar: sender.avatar_url
        ? { source: 'url' as const, url: sender.avatar_url }
        : { source: 'seed' as const, seed: sender.avatar_seed ?? sender.id },
    },
    prefs: { timezone: sender.timezone ?? null },
    ui: { themeKey: sender.ui_theme_key ?? null },
    meta: { createdAt: '', updatedAt: '' },
  } as unknown as UserProfileVM;
}

/**
 * Map a message row and its separately loaded payload, reactions, and optional thread
 * into the UI-facing message contract.
 */
export function mapRowToMessageVM(
  row: RawMessageRow,
  payload: Record<string, unknown> | null,
  reactions: ReactionVM[],
  thread?: ThreadVM,
): MessageVM {
  const c = payload ?? {};
  const sender = buildSenderProfile(
    row.sender ?? {
      id: row.sender_profile_id,
      display_name: 'Unknown',
      first_name: null,
      last_name: null,
      avatar_url: null,
      avatar_seed: row.sender_profile_id,
      kind: null,
      timezone: null,
      ui_theme_key: null,
    },
    row.org_id,
  );
  const previewText = String(c.text ?? '');
  const replyTo =
    c.replyTo && typeof c.replyTo === 'object'
      ? (c.replyTo as MessageReplyReferenceVM)
      : undefined;
  const mentions = Array.isArray(c.mentions)
    ? (c.mentions as MessageMentionVM[])
    : undefined;

  const state: MessageStateVM | undefined = row.is_edited
    ? { isEdited: true, ...(row.edited_at ? { editedAt: row.edited_at } : {}) }
    : undefined;

  const base = {
    ids: { id: row.id, orgId: row.org_id },
    core: {
      type: row.type,
      sender,
      createdAt: row.created_at,
      visibility:
        row.visibility_type === 'specific-users'
          ? {
              type: 'specific-users' as const,
              userIds: row.visibility_user_ids ?? [],
            }
          : { type: 'all' as const },
    },
    social: { reactions, ...(thread ? { thread } : {}), ...(replyTo ? { replyTo } : {}) },
    ...(state ? { state } : {}),
    // Who confirmed is added by the API, which alone may read it.
    ...(row.is_urgent || row.asks_acknowledgement
      ? {
          notice: {
            urgent: Boolean(row.is_urgent),
            asksAcknowledgement: Boolean(row.asks_acknowledgement),
            acknowledgedByMe: false,
            acknowledgedCount: 0,
          },
        }
      : {}),
  };

  switch (row.type) {
    case 'text':
      return {
        ...base,
        content: { text: previewText, ...(mentions ? { mentions } : {}) },
      } as MessageVM;
    case 'lesson-assignment':
      return { ...base, content: { text: previewText }, assignment: c } as MessageVM;
    case 'homework-submission':
      return { ...base, content: { text: previewText }, homework: c } as MessageVM;
    case 'progress-update':
      return { ...base, content: { text: previewText }, progress: c } as MessageVM;
    case 'event-reminder':
      return { ...base, content: { text: previewText }, event: c } as MessageVM;
    case 'session-summary':
    case 'session-complete':
      return { ...base, content: { text: previewText }, session: c } as MessageVM;
    case 'session-booking':
      return { ...base, content: { text: previewText }, booking: c } as MessageVM;
    case 'payment-reminder':
      return { ...base, content: { text: previewText }, payment: c } as MessageVM;
    case 'feedback-request':
      return { ...base, content: { text: previewText }, feedback: c } as MessageVM;
    case 'image': {
      const attachments =
        Array.isArray(c.attachments) && c.attachments.length > 0
          ? (c.attachments as Record<string, unknown>[])
          : [c];
      return {
        ...base,
        content: previewText ? { text: previewText } : undefined,
        attachment: attachments[0],
        attachments,
      } as MessageVM;
    }
    case 'file': {
      const attachments =
        Array.isArray(c.attachments) && c.attachments.length > 0
          ? (c.attachments as Record<string, unknown>[])
          : [c];
      return {
        ...base,
        content: previewText ? { text: previewText } : undefined,
        attachment: attachments[0],
        attachments,
      } as MessageVM;
    }
    case 'link-preview':
      return {
        ...base,
        content: c.text ? { text: String(c.text) } : undefined,
        link: {
          url: String(c.url ?? ''),
          title: String(c.title ?? ''),
          description: typeof c.description === 'string' ? c.description : undefined,
          imageUrl: typeof c.imageUrl === 'string' ? c.imageUrl : undefined,
          siteName: typeof c.siteName === 'string' ? c.siteName : undefined,
          favicon: typeof c.favicon === 'string' ? c.favicon : undefined,
        },
      } as MessageVM;
    case 'audio-recording':
      return {
        ...base,
        content: previewText ? { text: previewText } : undefined,
        audio: c,
      } as MessageVM;
    default:
      return { ...base, content: { text: previewText } } as MessageVM;
  }
}
