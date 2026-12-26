import type { NotificationPreferencesService } from '@iconicedu/api/modules/notification-preferences/notification-preferences.service';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
import { ProfilesService } from './profiles.service';

jest.mock('@iconicedu/api/lib/supabase/session', () => ({
  createSupabaseSessionClient: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));
const service = new ProfilesService({} as NotificationPreferencesService);
beforeEach(() => jest.clearAllMocks());
it('saves normalized location with the session and live profile id filter', async () => {
  const chain = {
    update: jest.fn(),
    eq: jest.fn(),
    is: jest.fn(),
    select: jest.fn(),
    single: jest
      .fn()
      .mockResolvedValue({ data: { id: 'profile-1', org_id: 'org-1' }, error: null }),
  };
  for (const method of ['update', 'eq', 'is', 'select'] as const)
    chain[method].mockReturnValue(chain);
  const from = jest.fn().mockReturnValue(chain);
  jest
    .mocked(createSupabaseSessionClient)
    .mockReturnValue({ from } as unknown as ReturnType<
      typeof createSupabaseSessionClient
    >);
  const upsert = jest.fn().mockResolvedValue({ error: null });
  const serviceFrom = jest.fn().mockReturnValue({ upsert });
  jest
    .mocked(createSupabaseServiceClient)
    .mockReturnValue({ from: serviceFrom } as unknown as ReturnType<
      typeof createSupabaseServiceClient
    >);
  await service.updateLocation('session-token', 'profile-1', {
    countryCode: 'US',
    city: ' New York ',
    region: ' NY ',
    postalCode: '00501',
  });
  expect(createSupabaseSessionClient).toHaveBeenCalledWith('session-token');
  expect(chain.eq).toHaveBeenCalledWith('id', 'profile-1');
  expect(chain.is).toHaveBeenCalledWith('deleted_at', null);
  expect(chain.update).toHaveBeenCalledWith(
    expect.objectContaining({
      country_code: 'US',
      country_name: 'United States',
      region: 'New York',
    }),
  );
  // City and postal code are private: they go to their own table, never to profiles.
  const profileUpdate = chain.update.mock.calls[0]![0] as Record<string, unknown>;
  expect(profileUpdate).not.toHaveProperty('city');
  expect(profileUpdate).not.toHaveProperty('postal_code');
  expect(serviceFrom).toHaveBeenCalledWith('profile_private_details');
  expect(upsert).toHaveBeenCalledWith(
    expect.objectContaining({
      profile_id: 'profile-1',
      org_id: 'org-1',
      city: 'New York',
      postal_code: '00501',
    }),
    expect.anything(),
  );
});
it('rejects a missing US ZIP before contacting the database', async () => {
  await expect(
    service.updateLocation('session-token', 'profile-1', {
      countryCode: 'US',
      city: 'New York',
      region: 'NY',
    }),
  ).rejects.toThrow('zip code');
  expect(createSupabaseSessionClient).not.toHaveBeenCalled();
});
