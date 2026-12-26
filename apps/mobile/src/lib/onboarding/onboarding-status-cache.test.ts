import { QueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/lib/api/query-keys';
import { forgetOnboardingStatus } from './onboarding-status-cache';

let queryClient: QueryClient;
beforeEach(() => {
  queryClient = new QueryClient();
});
// Cached queries hold a 5-minute garbage-collection timer that keeps Jest alive.
afterEach(() => queryClient.clear());

describe('forgetOnboardingStatus', () => {
  it('removes only the signed-in user’s cached onboarding status', () => {
    queryClient.setQueryData(queryKeys.onboardingStatus('user-1'), { isComplete: false });
    queryClient.setQueryData(queryKeys.onboardingStatus('user-2'), { isComplete: false });

    forgetOnboardingStatus(queryClient, 'user-1');

    expect(
      queryClient.getQueryData(queryKeys.onboardingStatus('user-1')),
    ).toBeUndefined();
    expect(queryClient.getQueryData(queryKeys.onboardingStatus('user-2'))).toEqual({
      isComplete: false,
    });
  });

  it('does nothing without a signed-in user', () => {
    queryClient.setQueryData(queryKeys.onboardingStatus('user-1'), { isComplete: false });

    forgetOnboardingStatus(queryClient, null);

    expect(queryClient.getQueryData(queryKeys.onboardingStatus('user-1'))).toEqual({
      isComplete: false,
    });
  });
});
