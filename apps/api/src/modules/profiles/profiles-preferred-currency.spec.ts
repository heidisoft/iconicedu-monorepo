import { BadRequestException } from '@nestjs/common';
import type { NotificationPreferencesService } from '@iconicedu/api/modules/notification-preferences/notification-preferences.service';
import { ProfilesService } from './profiles.service';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';

jest.mock('@iconicedu/api/lib/supabase/session', () => ({
  createSupabaseSessionClient: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));

const service = new ProfilesService({} as NotificationPreferencesService);

function mockSession(saved: string | null) {
  const single = jest.fn().mockResolvedValue({
    data: { id: 'profile-1', preferred_currency: saved },
    error: null,
  });
  const select = jest.fn().mockReturnValue({ single });
  const is = jest.fn().mockReturnValue({ select });
  const eq = jest.fn().mockReturnValue({ is });
  const update = jest.fn().mockReturnValue({ eq });
  const from = jest.fn().mockReturnValue({ update });
  jest
    .mocked(createSupabaseSessionClient)
    .mockReturnValue({ from } as unknown as ReturnType<
      typeof createSupabaseSessionClient
    >);
  return { from, update, eq };
}

beforeEach(() => jest.clearAllMocks());

it('saves a known currency code, upper-cased, through the caller session', async () => {
  const { update, eq } = mockSession('AUD');

  await expect(
    service.updatePreferredCurrency('session-token', 'profile-1', ' aud '),
  ).resolves.toEqual({ id: 'profile-1', preferredCurrency: 'AUD' });

  expect(createSupabaseSessionClient).toHaveBeenCalledWith('session-token');
  expect(eq).toHaveBeenCalledWith('id', 'profile-1');
  expect(update).toHaveBeenCalledWith(
    expect.objectContaining({ preferred_currency: 'AUD' }),
  );
});

it.each([null, ''])('clears the currency for %p', async (currency) => {
  const { update } = mockSession(null);

  await service.updatePreferredCurrency('session-token', 'profile-1', currency);

  expect(update).toHaveBeenCalledWith(
    expect.objectContaining({ preferred_currency: null }),
  );
});

it.each(['ZZZ', 'dollars', 'US', 42, undefined])(
  'rejects %p before touching the database',
  async (currency) => {
    const { from } = mockSession(null);

    await expect(
      service.updatePreferredCurrency('session-token', 'profile-1', currency),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(from).not.toHaveBeenCalled();
  },
);
