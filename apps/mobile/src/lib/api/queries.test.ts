import {
  cancelRecurringSessionOccurrence,
  fetchChannelSessionCompletions,
  fetchChannelAttachments,
  fetchChannelMembers,
  fetchChannelMetaByChannelId,
  fetchFamilyLinks,
  fetchDirectMessageChannelMetaByChannelId,
  ensureDirectMessageChannelForProfiles,
  fetchSpaceSchedulesByChannelId,
  fetchActivityFeed,
  fetchSupervisedDirectMessages,
  editTextMessage,
  sendFileMessage,
  sendFilesMessage,
  sendTextMessage,
  toggleReaction,
  queryKeys,
  saveTimezoneStep,
} from './queries';

// ─── Supabase mock ──────────────────────────────────────────────────────────────

const mockFrom = jest.fn();

jest.mock('@/lib/supabase/client', () => ({
  supabase: {
    from: (...args: unknown[]) => mockFrom(...args),
    auth: {
      getSession: jest.fn(async () => ({
        data: { session: { access_token: 'token-123' } },
      })),
      getUser: jest.fn(async () => ({
        data: { user: { id: 'auth-user-1' } },
      })),
    },
  },
}));

const mockApiPost = jest.fn();
const mockApiGet = jest.fn();
const mockApiDelete = jest.fn();
const mockApiPut = jest.fn();
const mockApiPatch = jest.fn();

jest.mock('@/lib/api/http-client', () => ({
  apiPost: (...args: unknown[]) => mockApiPost(...args),
  apiGet: (...args: unknown[]) => mockApiGet(...args),
  apiDelete: (...args: unknown[]) => mockApiDelete(...args),
  apiPut: (...args: unknown[]) => mockApiPut(...args),
  apiPatch: (...args: unknown[]) => mockApiPatch(...args),
}));

// Build a chainable Supabase query mock that resolves at .order()
function createQueryChain(resolvedValue: { data: unknown; error: unknown }) {
  const chain: Record<string, jest.Mock> = {};
  const returnChain = () => chain;
  chain.select = jest.fn(returnChain);
  chain.eq = jest.fn(returnChain);
  chain.is = jest.fn(returnChain);
  chain.order = jest.fn().mockResolvedValue(resolvedValue);
  return chain;
}

function createSelectMaybeSingleChain(resolvedValue: { data: unknown; error: unknown }) {
  const chain: Record<string, jest.Mock> = {};
  const returnChain = () => chain;
  chain.select = jest.fn(returnChain);
  chain.eq = jest.fn(returnChain);
  chain.in = jest.fn(returnChain);
  chain.is = jest.fn(returnChain);
  chain.order = jest.fn(returnChain);
  chain.limit = jest.fn(returnChain);
  chain.maybeSingle = jest.fn().mockResolvedValue(resolvedValue);
  return chain;
}

function createInsertSingleChain(resolvedValue: { data: unknown; error: unknown }) {
  const chain: Record<string, jest.Mock> = {};
  const returnChain = () => chain;
  chain.insert = jest.fn(returnChain);
  chain.select = jest.fn(returnChain);
  chain.single = jest.fn().mockResolvedValue(resolvedValue);
  return chain;
}

function createInsertChain(resolvedValue: { error: unknown }) {
  return {
    insert: jest.fn().mockResolvedValue(resolvedValue),
  };
}

function createUpdateChain(resolvedValue: { error: unknown }) {
  const chain: Record<string, jest.Mock> = {};
  const returnChain = () => chain;
  chain.update = jest.fn(returnChain);
  chain.eq = jest.fn().mockResolvedValue(resolvedValue);
  return chain;
}

function createUpsertChain(resolvedValue: { error: unknown }) {
  return {
    upsert: jest.fn().mockResolvedValue(resolvedValue),
  };
}

// ─── Test data ──────────────────────────────────────────────────────────────────

const CHANNEL_ID = 'ch-test-1';
const ORG_ID = 'org-test-1';

const minimalRow = {
  id: 'sched-1',
  org_id: ORG_ID,
  title: 'Math Class',
  description: null,
  location: null,
  meeting_link: 'https://meet.example.com',
  start_at: '2026-03-01T10:00:00Z',
  end_at: '2026-03-01T11:00:00Z',
  timezone: null,
  status: 'scheduled',
  visibility: 'private',
  theme_key: null,
  source_kind: 'class_session',
  source_learning_space_id: 'space-1',
  source_channel_id: CHANNEL_ID,
  source_session_id: null,
  source_owner_user_id: null,
  source_created_by_user_id: null,
  source_related_learning_space_id: null,
  created_at: '2026-01-01T00:00:00Z',
  created_by: 'user-1',
  updated_at: null,
  updated_by: null,
  participants: [],
  recurrence: null,
};

// ─── fetchSpaceSchedulesByChannelId ────────────────────────────────────────────

describe('fetchSpaceSchedulesByChannelId', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('calls the schedules API with channel and org filters', async () => {
    mockApiGet.mockResolvedValue([]);

    await fetchSpaceSchedulesByChannelId(CHANNEL_ID, ORG_ID);

    expect(mockApiGet).toHaveBeenCalledWith('/schedules', {
      orgId: ORG_ID,
      channelId: CHANNEL_ID,
    });
  });

  it('returns empty array when there are no matching schedules', async () => {
    mockApiGet.mockResolvedValue([]);

    const result = await fetchSpaceSchedulesByChannelId(CHANNEL_ID, ORG_ID);

    expect(result).toEqual([]);
  });

  it('maps a schedule row to ClassScheduleVM', async () => {
    mockApiGet.mockResolvedValue([minimalRow]);

    const result = await fetchSpaceSchedulesByChannelId(CHANNEL_ID, ORG_ID);

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      ids: { id: 'sched-1', orgId: ORG_ID },
      title: 'Math Class',
      meetingLink: 'https://meet.example.com',
      startAt: '2026-03-01T10:00:00Z',
      endAt: '2026-03-01T11:00:00Z',
      status: 'scheduled',
      visibility: 'private',
      source: {
        kind: 'class_session',
        learningSpaceId: 'space-1',
        channelId: CHANNEL_ID,
      },
      participants: [],
      recurrence: undefined,
    });
  });

  it('maps recurrence data when present', async () => {
    const rowWithRecurrence = {
      ...minimalRow,
      recurrence: [
        {
          id: 'rec-1',
          org_id: ORG_ID,
          frequency: 'weekly',
          interval: 1,
          count: null,
          until: '2026-06-01',
          timezone: null,
          byday: ['MO', 'WE'],
          exceptions: [
            { id: 'exc-1', occurrence_key: '2026-03-09T10:00:00Z', reason: 'Holiday' },
          ],
          overrides: [],
        },
      ],
    };
    mockApiGet.mockResolvedValue([rowWithRecurrence]);

    const result = await fetchSpaceSchedulesByChannelId(CHANNEL_ID, ORG_ID);

    expect(result[0]!.recurrence).toBeDefined();
    expect(result[0]!.recurrence!.rule.frequency).toBe('weekly');
    expect(result[0]!.recurrence!.rule.interval).toBe(1);
    expect(result[0]!.recurrence!.rule.byWeekday).toEqual(['MO', 'WE']);
    expect(result[0]!.recurrence!.rule.until).toBe('2026-06-01');
    expect(result[0]!.recurrence!.exceptions).toHaveLength(1);
    expect(result[0]!.recurrence!.exceptions![0]!.occurrenceKey).toBe(
      '2026-03-09T10:00:00Z',
    );
    expect(result[0]!.recurrence!.exceptions![0]!.reason).toBe('Holiday');
    expect(result[0]!.recurrence!.overrides).toHaveLength(0);
  });

  it('maps multiple participants', async () => {
    const rowWithParticipants = {
      ...minimalRow,
      participants: [
        {
          id: 'p-1',
          org_id: ORG_ID,
          profile_id: 'profile-teacher-1',
          role: 'teacher',
          status: 'accepted',
          display_name: 'Ms Smith',
          avatar_url: null,
          theme_key: null,
        },
        {
          id: 'p-2',
          org_id: ORG_ID,
          profile_id: 'profile-student-1',
          role: 'student',
          status: 'pending',
          display_name: 'Jane',
          avatar_url: 'https://img/a.png',
          theme_key: 'teal',
        },
      ],
    };
    mockApiGet.mockResolvedValue([rowWithParticipants]);

    const result = await fetchSpaceSchedulesByChannelId(CHANNEL_ID, ORG_ID);

    expect(result[0]!.participants).toHaveLength(2);
    expect(result[0]!.participants[0]).toMatchObject({
      ids: { id: 'profile-teacher-1' },
      role: 'teacher',
      displayName: 'Ms Smith',
    });
    expect(result[0]!.participants[1]).toMatchObject({
      ids: { id: 'profile-student-1' },
      role: 'student',
      avatarUrl: 'https://img/a.png',
      themeKey: 'teal',
    });
  });

  it('handles null data gracefully', async () => {
    mockApiGet.mockResolvedValue(null);

    const result = await fetchSpaceSchedulesByChannelId(CHANNEL_ID, ORG_ID);

    expect(result).toEqual([]);
  });

  it('throws when the schedules API returns an error', async () => {
    mockApiGet.mockRejectedValue(new Error('Connection refused'));

    await expect(fetchSpaceSchedulesByChannelId(CHANNEL_ID, ORG_ID)).rejects.toThrow(
      'Connection refused',
    );
  });
});

describe('fetchChannelSessionCompletions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('calls the channel-states API with org and channel filters', async () => {
    mockApiGet.mockResolvedValue({ completions: [] });

    await fetchChannelSessionCompletions(CHANNEL_ID, ORG_ID);

    expect(mockApiGet).toHaveBeenCalledWith('/session-completions/channel-states', {
      orgId: ORG_ID,
      channelId: CHANNEL_ID,
    });
  });

  it('returns the confirmed and disputed occurrences and defaults to empty arrays', async () => {
    mockApiGet.mockResolvedValue({
      completions: [
        { scheduleId: 'sched-1', occurrenceKey: '2026-03-01T10:00:00+00:00' },
      ],
      disputed: [{ scheduleId: 'sched-2', occurrenceKey: '2026-03-08T10:00:00+00:00' }],
    });
    expect(await fetchChannelSessionCompletions(CHANNEL_ID, ORG_ID)).toEqual({
      completions: [
        { scheduleId: 'sched-1', occurrenceKey: '2026-03-01T10:00:00+00:00' },
      ],
      disputed: [{ scheduleId: 'sched-2', occurrenceKey: '2026-03-08T10:00:00+00:00' }],
    });

    mockApiGet.mockResolvedValue(undefined);
    expect(await fetchChannelSessionCompletions(CHANNEL_ID, ORG_ID)).toEqual({
      completions: [],
      disputed: [],
    });
  });
});

describe('cancelRecurringSessionOccurrence', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('posts a recurrence exception through the API and returns the inserted occurrence info', async () => {
    mockApiPost.mockResolvedValue({
      occurrence_key: '2026-03-10T14:30:00.000Z',
      reason: 'Staffing conflict',
    });

    const result = await cancelRecurringSessionOccurrence({
      orgId: ORG_ID,
      recurrenceId: 'rec-1',
      occurrenceKey: '2026-03-10T14:30:00.000Z',
      reason: 'Staffing conflict',
    });

    expect(mockApiPost).toHaveBeenCalledWith('/schedules/exceptions', {
      orgId: ORG_ID,
      scheduleId: 'rec-1',
      date: '2026-03-10T14:30:00.000Z',
      reason: 'Staffing conflict',
    });
    expect(result).toEqual({
      occurrenceKey: '2026-03-10T14:30:00.000Z',
      reason: 'Staffing conflict',
    });
  });
});

describe('sendTextMessage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('posts text messages through the API and returns the message id', async () => {
    mockApiPost.mockResolvedValue({ id: 'message-1' });

    const result = await sendTextMessage(
      'channel-1',
      'profile-1',
      'org-1',
      '  Hello mobile  ',
      'parent-1',
      'thread-123',
    );

    expect(mockApiPost).toHaveBeenCalledWith('/messages/text', {
      orgId: 'org-1',
      channelId: 'channel-1',
      senderProfileId: 'profile-1',
      content: 'Hello mobile',
      threadParentId: 'parent-1',
      threadId: 'thread-123',
    });
    expect(result).toEqual({ id: 'message-1' });
  });

  it('rejects blank messages before writing to Supabase', async () => {
    await expect(
      sendTextMessage('channel-1', 'profile-1', 'org-1', '   '),
    ).rejects.toThrow('Message text is required');

    expect(mockApiPost).not.toHaveBeenCalled();
  });

  it('passes replyToMessageId through for quote replies', async () => {
    mockApiPost.mockResolvedValue({ id: 'message-2' });

    await sendTextMessage(
      'channel-1',
      'profile-1',
      'org-1',
      'Sounds good',
      undefined,
      undefined,
      'original-message-1',
    );

    expect(mockApiPost).toHaveBeenCalledWith('/messages/text', {
      orgId: 'org-1',
      channelId: 'channel-1',
      senderProfileId: 'profile-1',
      content: 'Sounds good',
      threadParentId: undefined,
      threadId: undefined,
      replyToMessageId: 'original-message-1',
    });
  });

  it('includes clientMessageId and mentions in the body when provided', async () => {
    mockApiPost.mockResolvedValue({ id: 'message-1' });
    const mentions = [
      { profileId: 'profile-2', displayName: 'Jordan Lee', start: 3, end: 14 },
    ];

    await sendTextMessage(
      'channel-1',
      'profile-1',
      'org-1',
      'Hi @Jordan Lee',
      undefined,
      undefined,
      { clientMessageId: 'client-abc', mentions },
    );

    expect(mockApiPost).toHaveBeenCalledWith('/messages/text', {
      orgId: 'org-1',
      channelId: 'channel-1',
      senderProfileId: 'profile-1',
      content: 'Hi @Jordan Lee',
      threadParentId: undefined,
      threadId: undefined,
      clientMessageId: 'client-abc',
      mentions,
    });
  });
});

describe('editTextMessage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('PATCHes /messages/:id/text with orgId, messageId, and content', async () => {
    mockApiPatch.mockResolvedValue({ id: 'message-1' });

    const result = await editTextMessage('message-1', 'org-1', '  Edited text  ');

    expect(mockApiPatch).toHaveBeenCalledWith('/messages/message-1/text', {
      orgId: 'org-1',
      messageId: 'message-1',
      content: 'Edited text',
    });
    expect(result).toEqual({ id: 'message-1' });
  });

  it('includes mentions when provided', async () => {
    mockApiPatch.mockResolvedValue({ id: 'message-1' });
    const mentions = [
      { profileId: 'profile-2', displayName: 'Jordan Lee', start: 0, end: 11 },
    ];

    await editTextMessage('message-1', 'org-1', '@Jordan Lee hi', mentions);

    expect(mockApiPatch).toHaveBeenCalledWith('/messages/message-1/text', {
      orgId: 'org-1',
      messageId: 'message-1',
      content: '@Jordan Lee hi',
      mentions,
    });
  });

  it('rejects blank content before calling the API', async () => {
    await expect(editTextMessage('message-1', 'org-1', '   ')).rejects.toThrow(
      'Message text is required',
    );
    expect(mockApiPatch).not.toHaveBeenCalled();
  });
});

describe('sendFileMessage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('posts single file messages through the API and returns the message id', async () => {
    mockApiPost.mockResolvedValue({ id: 'file-message-1' });

    const result = await sendFileMessage(
      'channel-1',
      'profile-1',
      'org-1',
      {
        name: 'notes.pdf',
        storagePath: 'org-1/channel-1/files/profile-1/notes.pdf',
        mimeType: 'application/pdf',
        size: 1234,
        durationSeconds: 9,
      },
      'caption',
      'parent-1',
      'thread-123',
    );

    expect(mockApiPost).toHaveBeenCalledWith('/messages/file', {
      orgId: 'org-1',
      channelId: 'channel-1',
      senderProfileId: 'profile-1',
      name: 'notes.pdf',
      storagePath: 'org-1/channel-1/files/profile-1/notes.pdf',
      mimeType: 'application/pdf',
      size: 1234,
      durationSeconds: 9,
      content: 'caption',
      threadParentId: 'parent-1',
      threadId: 'thread-123',
    });
    expect(result).toEqual({ id: 'file-message-1' });
  });
});

describe('sendFilesMessage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('posts multi-file messages through the API and returns the message id', async () => {
    mockApiPost.mockResolvedValue({ id: 'files-message-1' });

    const result = await sendFilesMessage(
      'channel-1',
      'profile-1',
      'org-1',
      [
        {
          name: 'a.png',
          storagePath: 'org-1/channel-1/images/profile-1/a.png',
          mimeType: 'image/png',
          size: 111,
        },
        {
          name: 'b.png',
          storagePath: 'org-1/channel-1/images/profile-1/b.png',
          mimeType: 'image/png',
          size: 222,
        },
      ],
      'caption',
      'parent-1',
      'thread-123',
    );

    expect(mockApiPost).toHaveBeenCalledWith('/messages/files', {
      orgId: 'org-1',
      channelId: 'channel-1',
      senderProfileId: 'profile-1',
      assets: [
        {
          name: 'a.png',
          storagePath: 'org-1/channel-1/images/profile-1/a.png',
          mimeType: 'image/png',
          size: 111,
        },
        {
          name: 'b.png',
          storagePath: 'org-1/channel-1/images/profile-1/b.png',
          mimeType: 'image/png',
          size: 222,
        },
      ],
      content: 'caption',
      threadParentId: 'parent-1',
      threadId: 'thread-123',
    });
    expect(result).toEqual({ id: 'files-message-1' });
  });

  it('rejects empty file batches before calling the API', async () => {
    await expect(sendFilesMessage('channel-1', 'profile-1', 'org-1', [])).rejects.toThrow(
      'No files provided',
    );

    expect(mockApiPost).not.toHaveBeenCalled();
  });
});

// ─── fetchActivityFeed ─────────────────────────────────────────────────────────

const ORG_ID_FEED = 'org-feed-1';
const PROFILE_ID = 'profile-1';

const leafRow = {
  id: 'item-1',
  org_id: ORG_ID_FEED,
  recipient_profile_id: PROFILE_ID,
  source_event_id: null,
  kind: 'leaf',
  occurred_at: new Date().toISOString(),
  created_at: new Date().toISOString(),
  tab_key: 'classes',
  audience: { scope: { kind: 'global' }, visibility: 'public' },
  verb: 'summary.posted',
  actor_profile_id: null,
  refs: {},
  content: { headline: { primary: 'Priya posted a session summary' } },
  summary: null,
  preview: null,
  action_button: null,
  expanded_content: null,
  importance: null,
  is_read: false,
  read_at: null,
  dedupe_key: null,
  metadata: null,
  updated_at: new Date().toISOString(),
  deleted_at: null,
};

describe('fetchActivityFeed', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('calls the activity-feed API with org and profile filters', async () => {
    mockApiGet.mockResolvedValue({
      sections: [],
      unreadCount: 0,
      activeTab: 'all',
      tabs: [],
    });

    await fetchActivityFeed(ORG_ID_FEED, PROFILE_ID);

    expect(mockApiGet).toHaveBeenCalledWith('/activity-feed', {
      orgId: ORG_ID_FEED,
      profileId: PROFILE_ID,
    });
  });

  it('returns the API payload unchanged for empty feeds', async () => {
    mockApiGet.mockResolvedValue({
      sections: [],
      unreadCount: 0,
      activeTab: 'all',
      tabs: [
        { key: 'all', label: 'All', badgeCount: 0 },
        { key: 'classes', label: 'Classes', badgeCount: 0 },
      ],
    });

    const result = await fetchActivityFeed(ORG_ID_FEED, PROFILE_ID);

    expect(result.sections).toEqual([]);
    expect(result.unreadCount).toBe(0);
    expect(result.activeTab).toBe('all');
    expect(result.tabs).toHaveLength(2);
  });

  it('returns hydrated feed payloads from the API unchanged', async () => {
    mockApiGet.mockResolvedValue({
      sections: [
        {
          id: 'today',
          label: 'Today',
          items: [
            {
              ...leafRow,
              ids: { id: 'item-1', orgId: ORG_ID_FEED },
              state: { isRead: false },
            },
          ],
        },
      ],
      unreadCount: 1,
      activeTab: 'all',
      tabs: [
        { key: 'all', label: 'All', badgeCount: 1 },
        { key: 'classes', label: 'Classes', badgeCount: 1 },
      ],
    });

    const result = await fetchActivityFeed(ORG_ID_FEED, PROFILE_ID);

    expect(result.sections).toHaveLength(1);
    expect(result.sections[0]?.label).toBe('Today');
    expect(result.unreadCount).toBe(1);
    expect(result.tabs.find((tab) => tab.key === 'classes')?.badgeCount).toBe(1);
  });

  it('throws when the activity-feed API returns an error', async () => {
    mockApiGet.mockRejectedValue(new Error('DB error'));

    await expect(fetchActivityFeed(ORG_ID_FEED, PROFILE_ID)).rejects.toThrow('DB error');
  });
});

// ─── toggleReaction ────────────────────────────────────────────────────────────

const MSG_ID = 'msg-1';
const ACCOUNT_ID = 'acct-1';
const REACTION_PROFILE_ID = 'profile-1';
const EMOJI = '👍';
const ORG = 'org-1';

describe('toggleReaction', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockApiPost.mockResolvedValue(undefined);
    mockApiDelete.mockResolvedValue(undefined);
  });

  it('calls apiPost /reactions when reactedByMe is false', async () => {
    await toggleReaction(MSG_ID, ACCOUNT_ID, REACTION_PROFILE_ID, EMOJI, ORG, false);

    expect(mockApiPost).toHaveBeenCalledWith('/reactions', {
      orgId: ORG,
      messageId: MSG_ID,
      emoji: EMOJI,
      accountId: ACCOUNT_ID,
      profileId: REACTION_PROFILE_ID,
    });
    expect(mockApiDelete).not.toHaveBeenCalled();
  });

  it('calls apiDelete /reactions when reactedByMe is true', async () => {
    await toggleReaction(MSG_ID, ACCOUNT_ID, REACTION_PROFILE_ID, EMOJI, ORG, true);

    expect(mockApiDelete).toHaveBeenCalledWith('/reactions', {
      orgId: ORG,
      messageId: MSG_ID,
      emoji: EMOJI,
      accountId: ACCOUNT_ID,
      profileId: REACTION_PROFILE_ID,
    });
    expect(mockApiPost).not.toHaveBeenCalled();
  });
});

// ─── fetchSupervisedDirectMessages ─────────────────────────────────────────────

const SUP_ORG = 'org-sup-1';
const GUARDIAN_ACCOUNT_ID = 'acct-guardian-1';
const GUARDIAN_PROFILE_ID = 'prof-guardian-1';

describe('fetchSupervisedDirectMessages', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('calls the supervised DM API with guardian context', async () => {
    mockApiGet.mockResolvedValue([]);

    await fetchSupervisedDirectMessages(
      SUP_ORG,
      GUARDIAN_ACCOUNT_ID,
      GUARDIAN_PROFILE_ID,
    );

    expect(mockApiGet).toHaveBeenCalledWith('/channels/supervised-dms', {
      orgId: SUP_ORG,
      guardianAccountId: GUARDIAN_ACCOUNT_ID,
      guardianProfileId: GUARDIAN_PROFILE_ID,
    });
  });

  it('does not short-circuit empty params and leaves validation to the API', async () => {
    mockApiGet.mockResolvedValue([]);

    await fetchSupervisedDirectMessages('', GUARDIAN_ACCOUNT_ID, GUARDIAN_PROFILE_ID);

    expect(mockApiGet).toHaveBeenCalledWith('/channels/supervised-dms', {
      orgId: '',
      guardianAccountId: GUARDIAN_ACCOUNT_ID,
      guardianProfileId: GUARDIAN_PROFILE_ID,
    });
  });

  it('returns the API payload as channel list items', async () => {
    mockApiGet.mockResolvedValue([
      {
        id: 'ch-supervised-1',
        org_id: SUP_ORG,
        kind: 'dm',
        is_supervised: true,
        supervised_child_name: 'Alice',
        participants: [{ id: 'prof-teacher-1', display_name: 'Ms Smith' }],
      },
    ]);

    const result = await fetchSupervisedDirectMessages(
      SUP_ORG,
      GUARDIAN_ACCOUNT_ID,
      GUARDIAN_PROFILE_ID,
    );

    expect(result).toHaveLength(1);
    expect(result[0]!.id).toBe('ch-supervised-1');
    expect(result[0]!.is_supervised).toBe(true);
    expect(result[0]!.supervised_child_name).toBe('Alice');
    expect(result[0]!.participants).toHaveLength(1);
    expect(result[0]!.participants![0]!.id).toBe('prof-teacher-1');
  });

  it('surfaces API failures', async () => {
    mockApiGet.mockRejectedValue(new Error('Forbidden'));

    await expect(
      fetchSupervisedDirectMessages(SUP_ORG, GUARDIAN_ACCOUNT_ID, GUARDIAN_PROFILE_ID),
    ).rejects.toThrow('Forbidden');
  });
});

describe('fetchDirectMessageChannelMetaByChannelId', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('calls the DM metadata API with profile context', async () => {
    mockApiGet.mockResolvedValue({ id: 'ch-1', kind: 'dm', participants: [] });

    const result = await fetchDirectMessageChannelMetaByChannelId(
      SUP_ORG,
      GUARDIAN_PROFILE_ID,
      GUARDIAN_ACCOUNT_ID,
      'ch-1',
    );

    expect(mockApiGet).toHaveBeenCalledWith('/channels/ch-1/dm-meta', {
      orgId: SUP_ORG,
      profileId: GUARDIAN_PROFILE_ID,
      accountId: GUARDIAN_ACCOUNT_ID,
    });
    expect(result).toMatchObject({ id: 'ch-1', kind: 'dm' });
  });

  it('returns null when required identifiers are missing', async () => {
    await expect(
      fetchDirectMessageChannelMetaByChannelId('', GUARDIAN_PROFILE_ID, 'acct-1', 'ch-1'),
    ).resolves.toBeNull();

    expect(mockApiGet).not.toHaveBeenCalled();
  });
});

describe('fetchChannelMembers', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('loads channel members through the API', async () => {
    mockApiGet.mockResolvedValue([
      {
        id: 'profile-2',
        name: 'Tutor Jane',
        avatarSeed: 'jane-seed',
        role: 'educator',
        accountId: 'account-2',
        bio: null,
        email: null,
      },
    ]);

    const result = await fetchChannelMembers(SUP_ORG, 'channel-1', GUARDIAN_PROFILE_ID);

    expect(mockApiGet).toHaveBeenCalledWith('/channels/channel-1/members', {
      orgId: SUP_ORG,
      profileId: GUARDIAN_PROFILE_ID,
    });
    expect(result).toHaveLength(1);
    expect(result[0]!.name).toBe('Tutor Jane');
  });

  it('returns an empty list when required identifiers are missing', async () => {
    await expect(fetchChannelMembers(SUP_ORG, '', GUARDIAN_PROFILE_ID)).resolves.toEqual(
      [],
    );

    expect(mockApiGet).not.toHaveBeenCalled();
  });
});

describe('ensureDirectMessageChannelForProfiles', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('posts to the ensure DM API with both profile ids', async () => {
    mockApiPost.mockResolvedValue({ channelId: 'dm-1', topic: 'Avery' });

    const result = await ensureDirectMessageChannelForProfiles(
      SUP_ORG,
      GUARDIAN_PROFILE_ID,
      'prof-teacher-1',
    );

    expect(mockApiPost).toHaveBeenCalledWith('/channels/ensure-dm', {
      orgId: SUP_ORG,
      profileId: GUARDIAN_PROFILE_ID,
      otherProfileId: 'prof-teacher-1',
    });
    expect(result).toMatchObject({ channelId: 'dm-1', topic: 'Avery' });
  });

  it('returns null without calling the API when the target is the current profile', async () => {
    await expect(
      ensureDirectMessageChannelForProfiles(
        SUP_ORG,
        GUARDIAN_PROFILE_ID,
        GUARDIAN_PROFILE_ID,
      ),
    ).resolves.toBeNull();

    expect(mockApiPost).not.toHaveBeenCalled();
  });
});

describe('fetchChannelMetaByChannelId', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('calls the channel metadata API with account context', async () => {
    mockApiGet.mockResolvedValue({ id: 'channel-1', kind: 'channel' });

    const result = await fetchChannelMetaByChannelId(
      SUP_ORG,
      GUARDIAN_ACCOUNT_ID,
      'channel-1',
    );

    expect(mockApiGet).toHaveBeenCalledWith('/channels/channel-1/meta', {
      orgId: SUP_ORG,
      accountId: GUARDIAN_ACCOUNT_ID,
    });
    expect(result).toMatchObject({ id: 'channel-1', kind: 'channel' });
  });

  it('returns null when required identifiers are missing', async () => {
    await expect(
      fetchChannelMetaByChannelId('', GUARDIAN_ACCOUNT_ID, 'channel-1'),
    ).resolves.toBeNull();

    expect(mockApiGet).not.toHaveBeenCalled();
  });
});

// ─── queryKeys ─────────────────────────────────────────────────────────────────

describe('queryKeys.spaceSchedules', () => {
  it('returns stable tuple key', () => {
    expect(queryKeys.spaceSchedules('ch-1', 'org-1')).toEqual([
      'space-sessions',
      'ch-1',
      'org-1',
    ]);
  });

  it('includes channelId and orgId in key for cache isolation', () => {
    const key1 = queryKeys.spaceSchedules('ch-1', 'org-1');
    const key2 = queryKeys.spaceSchedules('ch-2', 'org-1');
    expect(key1).not.toEqual(key2);
  });
});

describe('saveTimezoneStep', () => {
  beforeEach(() => {
    mockApiPut.mockReset();
    mockFrom.mockReset();
  });

  it('saves the time zone through the API instead of writing the profiles table', async () => {
    mockApiPut.mockResolvedValue({ id: 'profile-1' });

    await saveTimezoneStep('profile-1', 'Asia/Colombo');

    expect(mockApiPut).toHaveBeenCalledWith('/profiles/profile-1', {
      timezone: 'Asia/Colombo',
    });
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('surfaces API errors so the onboarding step can show them', async () => {
    mockApiPut.mockRejectedValue(new Error('timezone must be a valid IANA time zone.'));

    await expect(saveTimezoneStep('profile-1', 'Not/AZone')).rejects.toThrow(
      'timezone must be a valid IANA time zone.',
    );
  });
});

describe('channel files and family links come from apps/api (ADR-038 5a)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('lists a channel’s files through the API', async () => {
    mockApiGet.mockResolvedValue({ files: [], media: [] });
    await fetchChannelAttachments(SUP_ORG, 'channel-1', GUARDIAN_PROFILE_ID);
    expect(mockApiGet).toHaveBeenCalledWith('/channels/channel-1/files', {
      orgId: SUP_ORG,
      profileId: GUARDIAN_PROFILE_ID,
    });
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('lists a parent’s family links through the API', async () => {
    mockApiGet.mockResolvedValue([{ id: 'link-1', child_account_id: 'kid' }]);
    await expect(fetchFamilyLinks(SUP_ORG, 'account-1')).resolves.toEqual([
      { id: 'link-1', child_account_id: 'kid' },
    ]);
    expect(mockApiGet).toHaveBeenCalledWith('/accounts/account-1/family-links');
    expect(mockFrom).not.toHaveBeenCalled();
  });
});
