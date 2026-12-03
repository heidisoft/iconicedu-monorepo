import * as SecureStore from 'expo-secure-store';
import {
  cacheOnboardingCompletion,
  hasCachedOnboardingCompletion,
} from './onboarding-completion-cache';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
}));

const getItemAsync = SecureStore.getItemAsync as jest.MockedFunction<
  typeof SecureStore.getItemAsync
>;
const setItemAsync = SecureStore.setItemAsync as jest.MockedFunction<
  typeof SecureStore.setItemAsync
>;

beforeEach(() => jest.clearAllMocks());

it('keeps completion markers scoped to the authenticated user', async () => {
  getItemAsync.mockResolvedValueOnce('1');

  await expect(hasCachedOnboardingCompletion('user-1')).resolves.toBe(true);
  expect(getItemAsync).toHaveBeenCalledWith('onboarding_complete_v1:user-1');
});

it('stores only a boolean completion marker', async () => {
  setItemAsync.mockResolvedValueOnce(undefined);

  await cacheOnboardingCompletion('user-1');

  expect(setItemAsync).toHaveBeenCalledWith('onboarding_complete_v1:user-1', '1');
});
