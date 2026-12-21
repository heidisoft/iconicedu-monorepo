import { MessagePinsService } from './message-pins.service';
import { MessagesService } from '@iconicedu/api/modules/messages/messages.service';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
import {
  accessRpc,
  ARCHIVED_ACCESS,
} from '@iconicedu/api/lib/conversations/conversation-access.fake';
import type { ConversationAccessVM } from '@iconicedu/shared-types';
import { NotFoundException } from '@nestjs/common';

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/supabase/session', () => ({
  createSupabaseSessionClient: jest.fn(),
}));

function makeChain<T>(result: { data: T; error: null; count?: number }) {
  const chain: Record<string, unknown> = {};
  ['select', 'eq', 'is', 'upsert', 'update', 'limit'].forEach((method) => {
    chain[method] = jest.fn(() => chain);
  });
  chain.maybeSingle = jest.fn(async () => result);
  (chain as { then: (...args: unknown[]) => Promise<unknown> }).then = (
    resolve,
    reject,
  ) => Promise.resolve(result).then(resolve as never, reject as never);
  return chain;
}

describe('MessagePinsService.togglePin', () => {
  const messagesService = {} as unknown as MessagesService;
  const service = new MessagePinsService(messagesService);
  const input = {
    orgId: 'org-1',
    channelId: 'chan-1',
    messageId: 'message-1',
    isPinned: true,
    profileId: 'profile-1',
  };

  function serviceClient(
    options: {
      access?: Partial<ConversationAccessVM>;
      profile?: unknown;
      message?: unknown;
      pins?: { count?: number };
    } = {},
  ) {
    const pinsChain = makeChain({ data: null, error: null });
    (pinsChain as unknown as { then: (resolve: (v: unknown) => void) => void }).then = (
      resolve,
    ) => resolve({ data: null, error: null, count: options.pins?.count ?? 0 });
    const row = (data: unknown) => makeChain({ data, error: null });
    const chains: Record<string, ReturnType<typeof makeChain>> = {
      accounts: row({ id: 'account-1', status: 'active' }),
      profiles: row(options.profile ?? { id: 'profile-1', account_id: 'account-1' }),
      family_links: row({ id: 'link-1' }),
      messages: row(
        options.message === undefined ? { id: 'message-1' } : options.message,
      ),
      message_pins: pinsChain,
    };
    jest.mocked(createSupabaseServiceClient).mockReturnValue({
      from: (table: string) => chains[table],
      rpc: accessRpc({ canPin: true, ...options.access }),
    } as never);
    return chains;
  }

  beforeEach(() => {
    jest.mocked(createSupabaseServiceClient).mockReset();
    jest.mocked(createSupabaseSessionClient).mockReset();
  });

  it('pins for someone who may pin there', async () => {
    const chains = serviceClient();
    await expect(service.togglePin('auth-1', input)).resolves.toEqual({ success: true });
    expect(chains.message_pins!.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ pinned_by: 'profile-1' }),
      expect.anything(),
    );
  });

  it('refuses someone who may not, and an archived conversation', async () => {
    serviceClient({ access: { canPin: false } });
    await expect(service.togglePin('auth-1', input)).rejects.toThrow(
      'Pinning needs the Moderate messages permission',
    );
    serviceClient({ access: { ...ARCHIVED_ACCESS } });
    await expect(service.togglePin('auth-1', input)).rejects.toThrow('archived');
  });

  it('refuses to pin as a linked child', async () => {
    serviceClient({ profile: { id: 'profile-1', account_id: 'child-account' } });
    await expect(service.togglePin('auth-1', input)).rejects.toThrow(
      'That profile is not yours to pin with',
    );
  });

  it('refuses a message from another conversation, but still unpins a deleted one', async () => {
    serviceClient({ message: null });
    await expect(service.togglePin('auth-1', input)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      service.togglePin('auth-1', { ...input, isPinned: false }),
    ).resolves.toEqual({ success: true });
  });

  it('rejects pinning once the channel is at the pin limit', async () => {
    serviceClient({ pins: { count: 25 } });

    await expect(service.togglePin('auth-1', input)).rejects.toThrow(
      'already has the maximum of 25 pinned messages',
    );
  });

  it('allows unpinning even when the channel is at the pin limit (no count check)', async () => {
    const chains = serviceClient({ pins: { count: 25 } });

    await expect(
      service.togglePin('auth-1', { ...input, isPinned: false }),
    ).resolves.toEqual({ success: true });
    expect(chains.message_pins.update).toHaveBeenCalledWith(
      expect.objectContaining({ deleted_by: 'profile-1' }),
    );
  });
});
