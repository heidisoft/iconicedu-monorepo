import { ForbiddenException, InternalServerErrorException } from '@nestjs/common';
import type { ConversationAccessVM } from '@iconicedu/shared-types';
import {
  assertConversationAccess,
  resolveConversationAccess,
  type ConversationAction,
} from './conversation-access';
import { ARCHIVED_ACCESS, MEMBER_ACCESS } from './conversation-access.fake';

function input(access: Partial<ConversationAccessVM> | null, error: unknown = null) {
  const rpc = jest.fn(async (..._args: unknown[]) => ({
    data: access && { ...MEMBER_ACCESS, ...access },
    error,
  }));
  return {
    rpc,
    supabase: { rpc } as never,
    orgId: 'org',
    channelId: 'chan',
    authUserId: 'auth',
    profileId: 'me',
  };
}

const refusal = (access: Partial<ConversationAccessVM>, action: ConversationAction) =>
  assertConversationAccess(input(access), action).then(
    () => null,
    (error: ForbiddenException) => {
      expect(error).toBeInstanceOf(ForbiddenException);
      return error.getResponse() as { message: string; reason: string | null };
    },
  );

it('asks the database about the caller and never guesses when it cannot answer', async () => {
  const asked = input({});
  await expect(resolveConversationAccess(asked)).resolves.toMatchObject({
    canPost: true,
  });
  expect(asked.rpc).toHaveBeenCalledWith('resolve_conversation_access', {
    _org_id: 'org',
    _channel_id: 'chan',
    _auth_user_id: 'auth',
    _profile_id: 'me',
  });
  for (const broken of [input(null), input(null, { message: 'down' })]) {
    await expect(resolveConversationAccess(broken)).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
  }
});

it('allows what the answer allows', async () => {
  expect(await refusal({}, 'post')).toBeNull();
  expect(await refusal({}, 'change-own')).toBeNull();
  // An owner-only channel: members can't post but may still react and tidy up.
  const quiet = { canPost: false, canReply: false, reason: 'owners_only' } as const;
  expect(await refusal(quiet, 'react')).toBeNull();
  expect(await refusal(quiet, 'change-own')).toBeNull();
});

it('gives the switch as the reason only when the conversation is open to them', async () => {
  expect(await refusal({ canReact: false }, 'react')).toMatchObject({
    message: 'Reactions are off in this channel.',
  });
  expect(await refusal(ARCHIVED_ACCESS, 'react')).toMatchObject({ reason: 'archived' });
  expect((await refusal(ARCHIVED_ACCESS, 'react'))!.message).not.toContain('off');
  const observer = {
    ...ARCHIVED_ACCESS,
    mode: 'observer',
    reason: 'observer',
    isMember: false,
  } as const;
  for (const action of ['post', 'reply', 'react', 'change-own'] as const) {
    expect(await refusal(observer, action)).toMatchObject({ reason: 'observer' });
  }
  expect((await refusal(observer, 'react'))!.message).not.toContain('Reactions are off');
});
