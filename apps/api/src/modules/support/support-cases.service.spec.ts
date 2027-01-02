import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { SupportCasesService } from './support-cases.service';

jest.mock('@iconicedu/api/lib/supabase/service');

describe('SupportCasesService', () => {
  const maybeSingle = jest.fn();
  const sendTextMessage = jest.fn();
  const cases = new SupportCasesService({ sendTextMessage } as never);
  const input = {
    authUserId: 'auth',
    accessToken: 'token',
    orgId: 'org',
    profileId: 'tutor',
    category: 'tutor_pay' as const,
    content: 'Please review my rate',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(cases['logger'], 'error').mockImplementation();
    const query: Record<string, unknown> = { maybeSingle };
    for (const method of ['select', 'eq', 'neq', 'is', 'order', 'limit'])
      query[method] = () => query;
    jest
      .mocked(createSupabaseServiceClient)
      .mockReturnValue({ from: () => query } as never);
  });

  it('asks support as the person, in the case’s category', async () => {
    maybeSingle.mockResolvedValue({ data: { id: 'support' }, error: null });
    await expect(cases.open(input)).resolves.toBe(true);
    expect(sendTextMessage).toHaveBeenCalledWith(
      'auth',
      'token',
      {
        orgId: 'org',
        channelId: 'support',
        senderProfileId: 'tutor',
        content: 'Please review my rate',
      },
      'tutor_pay',
    );
  });

  it('never fails what the person was doing', async () => {
    maybeSingle.mockResolvedValue({ data: null, error: null });
    await expect(cases.open(input)).resolves.toBe(false);
    maybeSingle.mockResolvedValue({ data: { id: 'support' }, error: null });
    sendTextMessage.mockRejectedValue(new Error('down'));
    await expect(cases.open(input)).resolves.toBe(false);
  });
});
