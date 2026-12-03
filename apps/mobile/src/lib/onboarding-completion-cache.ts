import * as SecureStore from 'expo-secure-store';

const KEY_PREFIX = 'onboarding_complete_v1:';

function keyForUser(userId: string) {
  return `${KEY_PREFIX}${userId}`;
}

export async function hasCachedOnboardingCompletion(userId: string): Promise<boolean> {
  if (!userId) return false;
  return (await SecureStore.getItemAsync(keyForUser(userId))) === '1';
}

export async function cacheOnboardingCompletion(userId: string): Promise<void> {
  if (!userId) return;
  await SecureStore.setItemAsync(keyForUser(userId), '1');
}
