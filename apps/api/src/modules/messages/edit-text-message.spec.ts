import { MessagesService } from '@iconicedu/api/modules/messages/messages.service';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
import {
  accessRpc,
  ARCHIVED_ACCESS,
} from '@iconicedu/api/lib/conversations/conversation-access.fake';
import {
  BadRequestException,
  ForbiddenException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));

jest.mock('@iconicedu/api/lib/supabase/session', () => ({
  createSupabaseSessionClient: jest.fn(),
}));

/** A thenable, chainable stand-in for a Supabase PostgrestFilterBuilder. */
function makeChain<T>(
  result: { data: T; error: null } | { data: null; error: { message: string } },
) {
  const chain: Record<string, unknown> = {};
  ['select', 'eq', 'is', 'update', 'insert', 'upsert', 'returns'].forEach((method) => {
    chain[method] = jest.fn(() => chain);
  });
  chain.maybeSingle = jest.fn(async () => result);
  chain.single = jest.fn(async () => result);
  (chain as { then: (...args: unknown[]) => Promise<unknown> }).then = (
    resolve,
    reject,
  ) => Promise.resolve(result).then(resolve as never, reject as never);
  return chain;
}

const ORG_ID = 'org-1';
const CHANNEL_ID = 'chan-1';
const SENDER_PROFILE_ID = 'profile-sender';
const AUTH_USER_ID = 'auth-user-1';
const MESSAGE_ID = 'message-1';

function baseMessageRow(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: MESSAGE_ID,
    org_id: ORG_ID,
    channel_id: CHANNEL_ID,
    sender_profile_id: SENDER_PROFILE_ID,
    type: 'text',
    created_at: new Date().toISOString(),
    deleted_at: null,
    ...overrides,
  };
}

function setUpServiceClient(input: {
  messageRow: ReturnType<typeof baseMessageRow> | null;
  accountId?: string;
  senderAccountId?: string;
  /** Simulates the is_edited UPDATE matching zero rows (defaults to a single matching row). */
  messagesUpdateMatchedRows?: Array<{ id: string }>;
  /** Whether the message's conversation is archived. */
  archived?: boolean;
  /** Active channel member profile ids, for mention sanitization. */
  channelMemberIds?: string[];
}) {
  const accountId = input.accountId ?? 'account-1';
  const senderAccountId = input.senderAccountId ?? accountId;

  const messageSelectChain = makeChain({ data: input.messageRow, error: null });
  const accountsChain = makeChain({
    data: { id: accountId, org_id: ORG_ID, status: 'active' },
    error: null,
  });
  const profilesChain = makeChain({
    data: {
      id: SENDER_PROFILE_ID,
      org_id: ORG_ID,
      account_id: senderAccountId,
      display_name: 'Sender',
      first_name: null,
      last_name: null,
      avatar_url: null,
      avatar_seed: null,
      kind: 'guardian',
    },
    error: null,
  });
  const familyLinksChain = makeChain({ data: null, error: null });
  const messageTextUpdateChain = makeChain({ data: null, error: null });
  const messagesUpdateChain = makeChain({
    data: input.messagesUpdateMatchedRows ?? [{ id: MESSAGE_ID }],
    error: null,
  });

  let messagesCallCount = 0;
  const from = jest.fn((table: string) => {
    if (table === 'messages') {
      messagesCallCount += 1;
      return messagesCallCount === 1 ? messageSelectChain : messagesUpdateChain;
    }
    if (table === 'channels') {
      return makeChain({ data: { purpose: 'general' }, error: null });
    }
    if (table === 'accounts') return accountsChain;
    if (table === 'profiles') return profilesChain;
    if (table === 'family_links') return familyLinksChain;
    if (table === 'message_text') return messageTextUpdateChain;
    if (table === 'channel_members') {
      return makeChain({
        data: (input.channelMemberIds ?? []).map((profile_id) => ({ profile_id })),
        error: null,
      });
    }
    throw new Error(`Unexpected table access in test: ${table}`);
  });

  jest.mocked(createSupabaseServiceClient).mockReturnValue({
    from,
    rpc: accessRpc(input.archived ? ARCHIVED_ACCESS : {}),
  } as never);
  return { messageTextUpdateChain, messagesUpdateChain };
}

describe('MessagesService.editTextMessage', () => {
  const service = new MessagesService();

  beforeEach(() => {
    jest.mocked(createSupabaseServiceClient).mockReset();
    jest.mocked(createSupabaseSessionClient).mockReset();
  });

  it('rejects edits in an archived conversation', async () => {
    const { messageTextUpdateChain } = setUpServiceClient({
      messageRow: baseMessageRow(),
      archived: true,
    });

    await expect(
      service.editTextMessage(AUTH_USER_ID, 'token', MESSAGE_ID, {
        orgId: ORG_ID,
        messageId: MESSAGE_ID,
        content: 'too late',
      }),
    ).rejects.toThrow('This conversation is archived and read-only');
    expect(messageTextUpdateChain.update).not.toHaveBeenCalled();
  });

  it('updates the message_text payload and marks the message edited', async () => {
    const { messageTextUpdateChain, messagesUpdateChain } = setUpServiceClient({
      messageRow: baseMessageRow(),
    });

    const result = await service.editTextMessage(AUTH_USER_ID, 'token', MESSAGE_ID, {
      orgId: ORG_ID,
      messageId: MESSAGE_ID,
      content: 'updated text',
    });

    expect(result).toEqual({ id: MESSAGE_ID });
    expect(messageTextUpdateChain.update).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: { text: 'updated text' },
      }),
    );
    expect(messagesUpdateChain.update).toHaveBeenCalledWith(
      expect.objectContaining({ is_edited: true }),
    );
  });

  describe('mentions', () => {
    const content = 'Thanks @Pat and @Sam';
    const mentions = [
      { profileId: 'parent-1', displayName: 'Pat', start: 7, end: 11 },
      { profileId: 'parent-2', displayName: 'Sam', start: 16, end: 20 },
    ];

    it('drops mentions of members outside a private audience', async () => {
      const { messageTextUpdateChain } = setUpServiceClient({
        messageRow: baseMessageRow({
          visibility_type: 'specific-users',
          visibility_user_ids: [SENDER_PROFILE_ID, 'parent-1'],
        }),
        channelMemberIds: [SENDER_PROFILE_ID, 'parent-1', 'parent-2'],
      });

      await service.editTextMessage(AUTH_USER_ID, 'token', MESSAGE_ID, {
        orgId: ORG_ID,
        messageId: MESSAGE_ID,
        content,
        mentions,
      });

      expect(messageTextUpdateChain.update).toHaveBeenCalledWith(
        expect.objectContaining({ payload: { text: content, mentions: [mentions[0]] } }),
      );
    });

    it('keeps mentions of any member on everyone messages', async () => {
      const { messageTextUpdateChain } = setUpServiceClient({
        messageRow: baseMessageRow({ visibility_type: 'all', visibility_user_ids: null }),
        channelMemberIds: [SENDER_PROFILE_ID, 'parent-1', 'parent-2'],
      });

      await service.editTextMessage(AUTH_USER_ID, 'token', MESSAGE_ID, {
        orgId: ORG_ID,
        messageId: MESSAGE_ID,
        content,
        mentions,
      });

      expect(messageTextUpdateChain.update).toHaveBeenCalledWith(
        expect.objectContaining({ payload: { text: content, mentions } }),
      );
    });
  });

  it('fails loudly instead of silently when the is_edited update matches no row', async () => {
    setUpServiceClient({
      messageRow: baseMessageRow(),
      messagesUpdateMatchedRows: [],
    });

    await expect(
      service.editTextMessage(AUTH_USER_ID, 'token', MESSAGE_ID, {
        orgId: ORG_ID,
        messageId: MESSAGE_ID,
        content: 'updated text',
      }),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
  });

  it('rejects editing a message outside the edit window', async () => {
    setUpServiceClient({
      messageRow: baseMessageRow({
        created_at: new Date(Date.now() - 20 * 60 * 1000).toISOString(),
      }),
    });

    await expect(
      service.editTextMessage(AUTH_USER_ID, 'token', MESSAGE_ID, {
        orgId: ORG_ID,
        messageId: MESSAGE_ID,
        content: 'too late',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects editing a non-text message', async () => {
    setUpServiceClient({ messageRow: baseMessageRow({ type: 'image' }) });

    await expect(
      service.editTextMessage(AUTH_USER_ID, 'token', MESSAGE_ID, {
        orgId: ORG_ID,
        messageId: MESSAGE_ID,
        content: 'nope',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects editing a deleted message', async () => {
    setUpServiceClient({
      messageRow: baseMessageRow({ deleted_at: new Date().toISOString() }),
    });

    await expect(
      service.editTextMessage(AUTH_USER_ID, 'token', MESSAGE_ID, {
        orgId: ORG_ID,
        messageId: MESSAGE_ID,
        content: 'nope',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects when the message does not belong to the given org', async () => {
    setUpServiceClient({ messageRow: baseMessageRow({ org_id: 'other-org' }) });

    await expect(
      service.editTextMessage(AUTH_USER_ID, 'token', MESSAGE_ID, {
        orgId: ORG_ID,
        messageId: MESSAGE_ID,
        content: 'nope',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects when the acting account cannot write as the sender profile', async () => {
    setUpServiceClient({
      messageRow: baseMessageRow(),
      accountId: 'account-1',
      senderAccountId: 'account-2',
    });

    await expect(
      service.editTextMessage(AUTH_USER_ID, 'token', MESSAGE_ID, {
        orgId: ORG_ID,
        messageId: MESSAGE_ID,
        content: 'nope',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
