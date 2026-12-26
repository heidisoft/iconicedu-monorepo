import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { DEFAULT_ORG_MEMBER_POLICIES } from '@iconicedu/shared-types';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { accessRpc } from '@iconicedu/api/lib/conversations/conversation-access.fake';
import { assertMayAttachFiles, MessagesService } from './messages.service';

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/supabase/session', () => ({
  createSupabaseSessionClient: jest.fn(),
}));
const mockRecordAudit = jest.fn();
jest.mock('@iconicedu/api/lib/org/audit-log', () => ({
  recordOrgAuditEvent: (...args: unknown[]) => mockRecordAudit(...args),
}));
const mockRecall = jest.fn();
jest.mock('@iconicedu/api/lib/activity/recall-message-activities', () => ({
  recallMessageActivities: (...args: unknown[]) => mockRecall(...args),
}));
const mockLoadPolicies = jest.fn();
jest.mock('@iconicedu/api/lib/org/member-policies', () => ({
  loadOrgMemberPolicies: (...args: unknown[]) => mockLoadPolicies(...args),
}));

const MESSAGE = {
  id: 'msg-1',
  org_id: 'org-1',
  channel_id: 'chan-1',
  sender_profile_id: 'author',
  deleted_at: null as string | null,
};

function fakeMessages(message: typeof MESSAGE | null, canModerate = false) {
  const update = jest.fn();
  const updateChain = { eq: jest.fn() };
  updateChain.eq.mockReturnValueOnce(updateChain).mockResolvedValueOnce({ error: null });
  update.mockReturnValue(updateChain);
  const select = {
    eq: jest.fn(() => select),
    maybeSingle: jest.fn().mockResolvedValue({ data: message, error: null }),
  };
  const client = {
    rpc: accessRpc({ canModerate }),
    from: jest.fn(() => ({ select: jest.fn(() => select), update })),
  };
  (createSupabaseServiceClient as jest.Mock).mockReturnValue(client);
  return { update };
}

describe('MessagesService.deleteMessage', () => {
  let service: MessagesService;
  const body = { orgId: 'org-1', profileId: 'actor' };

  beforeEach(() => {
    jest.clearAllMocks();
    service = new MessagesService();
    jest
      .spyOn(service, 'resolveWritableProfile')
      .mockImplementation(
        async (input) =>
          ({ accountId: 'actor-acct', profile: { id: input.senderProfileId } }) as never,
      );
  });

  it('lets authors delete their own message without moderation', async () => {
    const { update } = fakeMessages(MESSAGE);
    await expect(
      service.deleteMessage('auth-1', 'token', 'msg-1', { ...body, profileId: 'author' }),
    ).resolves.toEqual({ success: true });
    expect(update).toHaveBeenCalled();
    expect(mockRecordAudit).not.toHaveBeenCalled();
    // Ported from apps/web messages.stored.test.ts (ADR-038 phase 2).
    expect(mockRecall).toHaveBeenCalledWith(expect.anything(), {
      orgId: 'org-1',
      messageId: 'msg-1',
      actorProfileId: 'author',
      now: expect.any(String),
    });
  });

  it('needs to be a moderator there to delete someone else’s message, and records it', async () => {
    const { update } = fakeMessages(MESSAGE, true);
    await service.deleteMessage('auth-1', 'token', 'msg-1', body);
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ deleted_by: 'actor' }));
    expect(mockRecordAudit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        orgId: 'org-1',
        actorAccountId: 'actor-acct',
        action: 'message.moderated',
        targetId: 'msg-1',
        details: { channelId: 'chan-1', senderProfileId: 'author' },
      }),
    );
  });

  it('deletes nothing when the caller may not moderate', async () => {
    const { update } = fakeMessages(MESSAGE);
    await expect(
      service.deleteMessage('auth-1', 'token', 'msg-1', body),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(update).not.toHaveBeenCalled();
    expect(mockRecordAudit).not.toHaveBeenCalled();
    // Withdraws nothing when the delete is refused.
    expect(mockRecall).not.toHaveBeenCalled();
  });

  it('reports a missing or already deleted message as not found', async () => {
    fakeMessages({ ...MESSAGE, deleted_at: '2026-12-01T00:00:00Z' });
    await expect(
      service.deleteMessage('auth-1', 'token', 'msg-1', body),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('assertMayAttachFiles', () => {
  const client = {} as Parameters<typeof assertMayAttachFiles>[0];
  const rules = (studentAttachments: boolean) => ({
    ...DEFAULT_ORG_MEMBER_POLICIES,
    messaging: { ...DEFAULT_ORG_MEMBER_POLICIES.messaging, studentAttachments },
    updatedAt: null,
  });

  it('only stops students, and only when attachments are off', async () => {
    mockLoadPolicies.mockResolvedValue(rules(false));
    await expect(assertMayAttachFiles(client, 'org-1', 'child')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      assertMayAttachFiles(client, 'org-1', 'educator'),
    ).resolves.toBeUndefined();
    mockLoadPolicies.mockResolvedValue(rules(true));
    await expect(assertMayAttachFiles(client, 'org-1', 'child')).resolves.toBeUndefined();
  });
});
