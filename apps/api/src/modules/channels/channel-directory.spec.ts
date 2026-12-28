import { resolveActingProfile } from '@iconicedu/api/lib/actor/resolve-acting-profile';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { addOnsOff } from '../../../test/add-ons-mock';
import { ChannelsService } from './channels.service';

jest.mock('@iconicedu/api/lib/org/add-ons', () =>
  jest.requireActual('../../../test/add-ons-mock').addOnsModule(),
);
jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/actor/resolve-acting-profile', () => ({
  resolveActingProfile: jest.fn(),
}));

const input = {
  orgId: '00000000-0000-4000-8000-000000000001',
  profileId: '00000000-0000-4000-8000-000000000002',
};
const rpc = jest.fn();

beforeEach(() => {
  addOnsOff.clear();
  rpc.mockReset().mockResolvedValue({
    data: [{ channel_id: 'lounge', topic: 'Parents lounge' }],
    error: null,
  });
  jest.mocked(createSupabaseServiceClient).mockReturnValue({ rpc } as never);
  jest
    .mocked(resolveActingProfile)
    .mockResolvedValue({ profile: { id: input.profileId } } as never);
});
afterAll(() => addOnsOff.clear());

const directory = () =>
  ChannelsService.prototype.directory.call({} as ChannelsService, 'auth', input);

it('lists channels to browse while Community channels is on', async () => {
  await expect(directory()).resolves.toEqual([
    expect.objectContaining({ channelId: 'lounge' }),
  ]);
});

it('lists nothing while Community channels is off (ADR-042 §8)', async () => {
  addOnsOff.add('community_channels');
  await expect(directory()).resolves.toEqual([]);
  expect(rpc).not.toHaveBeenCalled();
});
