import { enforceRateLimit } from './rate-limit';

const client = (reply: unknown) => ({ rpc: jest.fn().mockResolvedValue(reply) });

describe('enforceRateLimit', () => {
  it('counts one use for the person', async () => {
    const supabase = client({ data: true, error: null });
    await enforceRateLimit(supabase as never, 'account-1', 'message.send');
    expect(supabase.rpc).toHaveBeenCalledWith('take_rate_limit', {
      p_subject_id: 'account-1',
      p_action: 'message.send',
      p_limit: 30,
      p_window_seconds: 60,
    });
  });

  it('refuses with 429 and plain words once the limit is passed', async () => {
    await expect(
      enforceRateLimit(
        client({ data: false, error: null }) as never,
        'account-1',
        'message.send',
      ),
    ).rejects.toMatchObject({ status: 429, message: expect.stringContaining('Wait') });
  });
});
