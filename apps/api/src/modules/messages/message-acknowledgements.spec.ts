import type { MessageVM } from '@iconicedu/shared-types';
import { noticeProblem, withAcknowledgements } from './message-acknowledgements';

describe('noticeProblem', () => {
  const base = { channelPurpose: 'announcements', isReply: false };
  it('allows urgent and confirmations on an announcement', () => {
    expect(noticeProblem({ ...base, urgent: true, askAcknowledgement: true })).toBeNull();
  });
  it('ignores ordinary messages anywhere', () => {
    expect(noticeProblem({ channelPurpose: 'general', isReply: true })).toBeNull();
  });
  it('refuses them elsewhere and on replies', () => {
    expect(noticeProblem({ ...base, channelPurpose: 'general', urgent: true })).toMatch(
      /Only announcements/,
    );
    expect(noticeProblem({ ...base, isReply: true, askAcknowledgement: true })).toMatch(
      /A reply/,
    );
  });
});

describe('withAcknowledgements', () => {
  const message = (id: string, asks: boolean) =>
    ({
      ids: { id, orgId: 'org' },
      notice: asks
        ? {
            urgent: false,
            asksAcknowledgement: true,
            acknowledgedByMe: false,
            acknowledgedCount: 0,
          }
        : undefined,
    }) as unknown as MessageVM;

  it('counts confirmations and marks mine, asking only about messages that ask', async () => {
    const asked: string[][] = [];
    const supabase = {
      from: () => ({
        select: () => ({
          in: (_column: string, ids: string[]) => {
            asked.push(ids);
            return {
              returns: async () => ({
                data: [
                  { message_id: 'a', profile_id: 'me' },
                  { message_id: 'a', profile_id: 'you' },
                ],
                error: null,
              }),
            };
          },
        }),
      }),
    };
    const [a, b] = await withAcknowledgements(
      supabase as never,
      [message('a', true), message('b', false)],
      'me',
    );
    expect(asked).toEqual([['a']]);
    expect(a.notice).toMatchObject({ acknowledgedByMe: true, acknowledgedCount: 2 });
    expect(b.notice).toBeUndefined();
  });

  it('does not ask at all when nothing asks', async () => {
    const supabase = { from: jest.fn() };
    await withAcknowledgements(supabase as never, [message('b', false)], 'me');
    expect(supabase.from).not.toHaveBeenCalled();
  });
});
