import { ActivityIndicator, Alert, StyleSheet, View } from 'react-native';
import {
  readPendingParentReferral,
  clearPendingParentReferral,
} from '@/lib/referrals/pending-referral';
import React, { useEffect, useState } from 'react';
import { Stack, useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/providers/auth-provider';
import { useTheme } from '@/providers/theme-provider';
import { fetchOnboardingStatus } from '@/lib/api/queries';
import { queryKeys } from '@/lib/api/query-keys';
import { useNotificationHandler } from '@/hooks/use-notification-handler';
import { PushConsentProvider } from '@/providers/push-consent-provider';
import { TourProvider } from '@/components/tour/tour-provider';
import {
  cacheOnboardingCompletion,
  hasCachedOnboardingCompletion,
} from '@/lib/onboarding-completion-cache';

const styles = StyleSheet.create({
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});

export default function AppLayout() {
  const { session, loading, setOnboardingCompletionStatus } = useAuth();
  const { colors } = useTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [onboardingCheckedUserId, setOnboardingCheckedUserId] = useState<string | null>(
    null,
  );

  useNotificationHandler();

  // Auth guard: redirect to login if not authenticated.
  useEffect(() => {
    if (loading) return;
    if (!session) {
      router.replace('/(auth)/login');
    }
  }, [session, loading, router]);

  // Onboarding guard: check once per user session before mounting app screens.
  // Uses a user-scoped TanStack Query cache so a previous signed-in user's
  // completed onboarding state cannot leak into a new signup session.
  useEffect(() => {
    if (loading || !session) {
      setOnboardingCheckedUserId(null);
      return;
    }

    let cancelled = false;
    const userId = session.user.id;

    Promise.resolve()
      .then(async () => {
        // Bind an accepted invitation to this login even when onboarding is already complete.
        const pending = await readPendingParentReferral(userId).catch(() => null);
        const cachedComplete = await hasCachedOnboardingCompletion(userId).catch(
          () => false,
        );
        if (cachedComplete && !pending) {
          return { isComplete: true };
        }

        const status = await queryClient.fetchQuery({
          queryKey: queryKeys.onboardingStatus(userId),
          queryFn: fetchOnboardingStatus,
          staleTime: 5 * 60 * 1000,
        });
        if (status.isComplete) {
          await cacheOnboardingCompletion(userId).catch(() => {});
        }
        if (status.isComplete && pending) {
          await clearPendingParentReferral({ code: pending.code, ownerId: userId });
          if (!cancelled)
            Alert.alert(
              'Invitation',
              'Referral rewards apply to new parent accounts only. You can continue with your existing account.',
            );
        }
        return status;
      })
      .then((status) => {
        if (cancelled) return;
        setOnboardingCompletionStatus(status.isComplete);
        if (!status.isComplete) {
          router.replace('/(auth)/profile-setup');
          return;
        }
        setOnboardingCheckedUserId(userId);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : '';
        if (message.includes('No account found')) {
          // New user with no account row — send to onboarding to create one.
          router.replace('/(auth)/profile-setup');
          return;
        }
        // Network error or timeout — let the user access the app.
        setOnboardingCheckedUserId(userId);
      });

    return () => {
      cancelled = true;
    };
    // Re-run only when the authenticated user changes (login/logout).
  }, [
    loading,
    queryClient,
    router,
    session,
    session?.user.id,
    setOnboardingCompletionStatus,
  ]);

  if (loading || !session || onboardingCheckedUserId !== session.user.id) {
    return (
      <View style={[styles.loading, { backgroundColor: colors.pageBg }]}>
        <ActivityIndicator size="large" color={colors.teal} />
      </View>
    );
  }

  return (
    <PushConsentProvider>
      <TourProvider>
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: colors.pageBg },
          }}
        ></Stack>
      </TourProvider>
    </PushConsentProvider>
  );
}
