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

function mockSession() {
  const single = jest.fn().mockResolvedValue({ data: { id: 'profile-1' }, error: null });
  const select = jest.fn().mockReturnValue({ single });
  const eq = jest.fn().mockReturnValue({ select });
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

it('saves a valid IANA time zone with the caller session and profile filter', async () => {
  const { update, eq } = mockSession();

  await service.update('session-token', 'profile-1', { timezone: ' Asia/Colombo ' });

  expect(createSupabaseSessionClient).toHaveBeenCalledWith('session-token');
  expect(eq).toHaveBeenCalledWith('id', 'profile-1');
  expect(update).toHaveBeenCalledWith(
    expect.objectContaining({ timezone: 'Asia/Colombo' }),
  );
});

it.each(['', '   ', 'Not/AZone', 'Mars/Olympus_Mons'])(
  'rejects the invalid time zone %p before touching the database',
  async (timezone) => {
    const { from } = mockSession();

    await expect(
      service.update('session-token', 'profile-1', { timezone }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(from).not.toHaveBeenCalled();
  },
);

it('leaves the time zone untouched when it is not part of the update', async () => {
  const { update } = mockSession();

  await service.update('session-token', 'profile-1', { firstName: 'Jane' });

  expect(update).toHaveBeenCalledWith(expect.objectContaining({ timezone: undefined }));
});
