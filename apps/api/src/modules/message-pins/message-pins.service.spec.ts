import { MessagePinsService } from './message-pins.service';
import { MessagesService } from '@iconicedu/api/modules/messages/messages.service';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
import { loadOrgAccess } from '@iconicedu/api/lib/auth/org-access';
import { ForbiddenException, NotFoundException } from '@nestjs/common';

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/supabase/session', () => ({
  createSupabaseSessionClient: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/auth/org-access', () => ({
  loadOrgAccess: jest.fn(),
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

  /** Service client whose tables answer as given; message_pins defaults to success. */
  function serviceClient(tables: {
    channel?: unknown;
    profile?: unknown;
    membership?: unknown;
    pins?: { count?: number };
  }) {
    const pinsChain = makeChain({ data: null, error: null });
    (pinsChain as unknown as { then: (resolve: (v: unknown) => void) => void }).then = (
      resolve,
    ) => resolve({ data: null, error: null, count: tables.pins?.count ?? 0 });
    const chains: Record<string, ReturnType<typeof makeChain>> = {
      channels: makeChain({ data: tables.channel ?? { id: 'chan-1' }, error: null }),
      profiles: makeChain({
        data:
          tables.profile === undefined
            ? { id: 'profile-1', kind: 'staff' }
            : tables.profile,
        error: null,
      }),
      channel_members: makeChain({ data: tables.membership ?? null, error: null }),
      message_pins: pinsChain,
    };
    const from = jest.fn((table: string) => {
      const chain = chains[table];
      if (!chain) throw new Error(`unexpected table ${table}`);
      return chain;
    });
    jest.mocked(createSupabaseServiceClient).mockReturnValue({ from } as never);
    return chains;
  }

  function access(permissions: string[]) {
    jest
      .mocked(loadOrgAccess)
      .mockResolvedValue({ accountId: 'account-1', permissions } as never);
  }

  beforeEach(() => {
    jest.mocked(createSupabaseServiceClient).mockReset();
    jest.mocked(createSupabaseSessionClient).mockReset();
    jest.mocked(loadOrgAccess).mockReset();
  });

  it('lets someone with Moderate messages pin in any channel of the organization', async () => {
    const chains = serviceClient({});
    access(['messages.moderate']);

    await expect(service.togglePin('auth-1', input)).resolves.toEqual({ success: true });
    expect(loadOrgAccess).toHaveBeenCalledWith('auth-1', 'org-1');
    expect(chains.message_pins.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ pinned_by: 'profile-1' }),
      expect.anything(),
    );
  });

  it('refuses staff whose role lacks Moderate messages', async () => {
    serviceClient({});
    access(['channels.view']);

    await expect(service.togglePin('auth-1', input)).rejects.toThrow(
      'Pinning needs the Moderate messages permission',
    );
  });

  it('lets a tutor pin in a channel they belong to', async () => {
    serviceClient({
      profile: { id: 'profile-1', kind: 'educator' },
      membership: { id: 'member-1' },
    });
    access([]);

    await expect(service.togglePin('auth-1', input)).resolves.toEqual({ success: true });
  });

  it('refuses a tutor in a channel they do not belong to', async () => {
    serviceClient({ profile: { id: 'profile-1', kind: 'educator' }, membership: null });
    access([]);

    await expect(service.togglePin('auth-1', input)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it("refuses to pin as a profile that isn't the caller's", async () => {
    serviceClient({ profile: null });
    access(['messages.moderate']);

    await expect(service.togglePin('auth-1', input)).rejects.toThrow(
      'That profile is not yours to pin with',
    );
  });

  it("refuses a channel outside the request's organization", async () => {
    const chains = serviceClient({});
    (chains.channels.maybeSingle as jest.Mock).mockResolvedValue({
      data: null,
      error: null,
    });
    access(['messages.moderate']);

    await expect(service.togglePin('auth-1', input)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(loadOrgAccess).not.toHaveBeenCalled();
  });

  it('rejects pinning once the channel is at the pin limit', async () => {
    serviceClient({ pins: { count: 25 } });
    access(['messages.moderate']);

    await expect(service.togglePin('auth-1', input)).rejects.toThrow(
      'already has the maximum of 25 pinned messages',
    );
  });

  it('allows unpinning even when the channel is at the pin limit (no count check)', async () => {
    const chains = serviceClient({ pins: { count: 25 } });
    access(['messages.moderate']);

    await expect(
      service.togglePin('auth-1', { ...input, isPinned: false }),
    ).resolves.toEqual({ success: true });
    expect(chains.message_pins.update).toHaveBeenCalledWith(
      expect.objectContaining({ deleted_by: 'profile-1' }),
    );
  });
});
