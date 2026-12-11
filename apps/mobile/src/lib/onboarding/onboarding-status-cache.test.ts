import { QueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/lib/api/query-keys';
import { forgetOnboardingStatus } from './onboarding-status-cache';

describe('forgetOnboardingStatus', () => {
  it('removes only the signed-in user’s cached onboarding status', () => {
    const queryClient = new QueryClient();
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
    const queryClient = new QueryClient();
    queryClient.setQueryData(queryKeys.onboardingStatus('user-1'), { isComplete: false });

    forgetOnboardingStatus(queryClient, null);

    expect(queryClient.getQueryData(queryKeys.onboardingStatus('user-1'))).toEqual({
      isComplete: false,
    });
  });
});
