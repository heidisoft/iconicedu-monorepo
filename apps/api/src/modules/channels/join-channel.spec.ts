import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { ConversationAccessVM } from '@iconicedu/shared-types';
import { MEMBER_ACCESS } from '@iconicedu/api/lib/conversations/conversation-access.fake';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { ChannelsService } from './channels.service';

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));

const VISITOR = {
  ...MEMBER_ACCESS,
  mode: 'visitor',
  reason: 'join_first',
  isMember: false,
  canPost: false,
  canJoin: true,
} satisfies ConversationAccessVM;
const target = { orgId: 'org', profileId: 'me', channelId: 'chan' };

function setup(before: ConversationAccessVM) {
  let access = before;
  const upsert = jest.fn(async (..._args: unknown[]) => {
    access = MEMBER_ACCESS;
    return { error: null };
  });
  const from = jest.fn((_table: string) => ({ upsert }));
  (createSupabaseServiceClient as jest.Mock).mockReturnValue({
    rpc: async () => ({ data: access, error: null }),
    from,
  });
  return { upsert, from };
}

describe('ChannelsService join and access', () => {
  const service = new ChannelsService({} as never, {} as never);

  it('adds someone who may join and returns what they can do now', async () => {
    const { upsert, from } = setup(VISITOR);
    await expect(service.getAccess('auth', target)).resolves.toEqual(VISITOR);
    await expect(service.join('auth', target)).resolves.toEqual(MEMBER_ACCESS);
    expect(from).toHaveBeenCalledWith('channel_members');
    // Someone who left before is the same member again, never a manager.
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ profile_id: 'me', deleted_at: null }),
      { onConflict: 'org_id,channel_id,profile_id' },
    );
    expect(upsert.mock.calls[0]![0]).not.toHaveProperty('role_in_channel', 'manager');
  });

  it('changes nothing for a member, and refuses a channel that is not open', async () => {
    let { upsert } = setup(MEMBER_ACCESS);
    await service.join('auth', target);
    expect(upsert).not.toHaveBeenCalled();
    ({ upsert } = setup({ ...VISITOR, canJoin: false }));
    await expect(service.join('auth', target)).rejects.toBeInstanceOf(ForbiddenException);
    expect(upsert).not.toHaveBeenCalled();
  });

  it('needs every id', async () => {
    setup(VISITOR);
    await expect(
      service.join('auth', { ...target, channelId: '' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
