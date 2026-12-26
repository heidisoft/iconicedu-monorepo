import React, { useEffect } from 'react';
import { Stack, useRouter, useSegments } from 'expo-router';
import { useAuth } from '@/providers/auth-provider';
import { useTheme } from '@/providers/theme-provider';

export default function AuthLayout() {
  const { session, loading } = useAuth();
  const { colors } = useTheme();
  const router = useRouter();
  const [group, screen] = useSegments() as readonly string[];

  useEffect(() => {
    if (loading || !session) return;
    // A root-level picker sheet can sit above profile setup while this layout
    // is still mounted. Redirect only from the actual sign-in screens.
    if (group === '(auth)' && (screen === 'login' || screen === 'otp')) {
      router.replace('/(app)/(tabs)');
    }
  }, [session, loading, group, screen, router]);

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.bg },
        animation: 'slide_from_right',
      }}
    />
  );
}
