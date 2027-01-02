import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  getProfileOnboardingStatus,
  saveProfileOnboardingStatus,
} from '@iconicedu/web/lib/api/onboarding-status';

const get = vi.fn();
const put = vi.fn();

vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({
    get: (...args: unknown[]) => get(...args),
    put: (...args: unknown[]) => put(...args),
  }),
}));

describe('profile onboarding status client', () => {
  beforeEach(() => vi.clearAllMocks());

  it('reads the profile status, and an empty answer as null', async () => {
    get.mockResolvedValueOnce({ id: 's', currentStep: 'profile' });
    await expect(getProfileOnboardingStatus({} as never, 'p-1')).resolves.toEqual({
      id: 's',
      currentStep: 'profile',
    });
    expect(get).toHaveBeenCalledWith(
      '/onboarding/profile-status',
      { profileId: 'p-1' },
      { cache: 'no-store' },
    );

    get.mockResolvedValueOnce(undefined);
    await expect(getProfileOnboardingStatus({} as never, 'p-1')).resolves.toBeNull();
  });

  it('saves the status with an explicit last completed step', async () => {
    put.mockResolvedValueOnce({ id: 's' });
    await saveProfileOnboardingStatus({} as never, {
      profileId: 'p-1',
      orgId: 'o-1',
      currentStep: null,
      completed: true,
    });
    expect(put).toHaveBeenCalledWith('/onboarding/profile-status', {
      profileId: 'p-1',
      orgId: 'o-1',
      currentStep: null,
      completed: true,
      lastCompletedStep: null,
    });
  });
});
