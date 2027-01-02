import { ForbiddenException } from '@nestjs/common';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
import {
  accessRpc,
  ARCHIVED_ACCESS,
} from '@iconicedu/api/lib/conversations/conversation-access.fake';
import type { ConversationAccessVM } from '@iconicedu/shared-types';
import { ReactionsService } from './reactions.service';

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/supabase/session', () => ({
  createSupabaseSessionClient: jest.fn(),
}));

type Row = Record<string, unknown> | null;

/** A client whose reads answer from `rows` and whose writes are recorded. */
function setup(
  options: {
    rows?: Record<string, Row>;
    inAudience?: boolean;
    access?: Partial<ConversationAccessVM>;
  } = {},
) {
  const rows: Record<string, Row> = {
    accounts: { id: 'acct-1', org_id: 'org-1', status: 'active' },
    profiles: { id: 'prof-1', org_id: 'org-1', account_id: 'acct-1', kind: 'guardian' },
    messages: { id: 'msg-1', channel_id: 'chan-1' },
    ...options.rows,
  };
  const writes: Array<{ table: string; kind: string; value?: unknown }> = [];
  const client = {
    rpc: accessRpc(options.access),
    from: (table: string) => {
      let inserted = false;
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        is: () => chain,
        upsert: (value: unknown) => {
          writes.push({ table, kind: 'upsert', value });
          inserted = true;
          return chain;
        },
        delete: () => {
          writes.push({ table, kind: 'delete' });
          return chain;
        },
        maybeSingle: async () => ({ data: rows[table] ?? null, error: null }),
        then: (resolve: (value: unknown) => void) =>
          resolve({ data: inserted ? [{ id: 'r-1' }] : null, count: 1, error: null }),
      };
      return chain;
    },
  };
  (createSupabaseServiceClient as jest.Mock).mockReturnValue(client);
  (createSupabaseSessionClient as jest.Mock).mockReturnValue({
    rpc: jest.fn().mockResolvedValue({ data: options.inAudience ?? true, error: null }),
  });
  return writes;
}

const input = {
  orgId: 'org-1',
  messageId: 'msg-1',
  emoji: '👍',
  accountId: 'acct-1',
  profileId: 'prof-1',
};

describe('ReactionsService', () => {
  const service = new ReactionsService();

  it('adds a reaction and saves the count of reactions', async () => {
    const writes = setup();
    await expect(service.add('auth-1', 'token', input)).resolves.toEqual({
      success: true,
    });
    expect(writes).toEqual([
      expect.objectContaining({ table: 'message_reactions', kind: 'upsert' }),
      expect.objectContaining({
        table: 'message_reaction_counts',
        value: expect.objectContaining({ count: 1 }),
      }),
    ]);
  });

  it.each([
    ['an observer, who can read the message', { inAudience: false }, input],
    [
      'a suspended account',
      { rows: { accounts: { id: 'acct-1', org_id: 'org-1', status: 'suspended' } } },
      input,
    ],
    ['an archived conversation', { access: ARCHIVED_ACCESS }, input],
    ['someone else’s account', {}, { ...input, accountId: 'acct-2' }],
  ])('refuses %s, adding and removing', async (_case, options, body) => {
    const writes = setup(options);
    await expect(service.add('auth-1', 'token', body)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.remove('auth-1', 'token', body)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(writes).toEqual([]);
  });

  // Ported from apps/web toggleMessageReactionAction (ADR-038 phase 2): the
  // caller's own reaction decides between adding and taking it back.
  it('toggles: adds a reaction the account has not made', async () => {
    const writes = setup();
    await expect(service.toggle('auth-1', 'token', input)).resolves.toEqual({
      success: true,
      reacted: true,
    });
    expect(writes[0]).toMatchObject({ table: 'message_reactions', kind: 'upsert' });
  });

  it('toggles: takes back a reaction the account already made', async () => {
    const writes = setup({ rows: { message_reactions: { id: 'r-1' } } });
    await expect(service.toggle('auth-1', 'token', input)).resolves.toEqual({
      success: true,
      reacted: false,
    });
    expect(writes[0]).toMatchObject({ table: 'message_reactions', kind: 'delete' });
  });

  it('toggles: refuses someone else’s account before reading anything', async () => {
    const writes = setup();
    await expect(
      service.toggle('auth-1', 'token', { ...input, accountId: 'acct-2' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(writes).toEqual([]);
  });

  it('only lets reactions be taken back once they are switched off', async () => {
    const writes = setup({ access: { canReact: false } });
    await expect(service.add('auth-1', 'token', input)).rejects.toThrow(
      'Reactions are off in this channel.',
    );
    expect(writes).toEqual([]);
    await expect(service.remove('auth-1', 'token', input)).resolves.toEqual({
      success: true,
    });
  });
});
