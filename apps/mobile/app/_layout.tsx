import { ReferralFlowBoundary } from '@/components/home/referral-flow-boundary';
import '../global.css';
import React, { useEffect } from 'react';
import { View, ActivityIndicator, StyleSheet } from 'react-native';
import { Stack } from 'expo-router';
import { PortalHost } from '@rn-primitives/portal';
import { SystemBars } from 'react-native-edge-to-edge';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppProviders } from '@/providers/app-providers';
import { useTheme } from '@/providers/theme-provider';
import { useAuth } from '@/providers/auth-provider';
import { useFamilyView } from '@/providers/family-view-provider';
import { ScreenTracker } from '@/components/analytics/screen-tracker';
import { AppLifecycleTracker } from '@/components/analytics/app-lifecycle-tracker';
import { PresenceTracker } from '@/components/presence/presence-tracker';
import { WhatsNewModal } from '@/components/updates/whats-new-modal';
import { UpdateRequiredBanner } from '@/components/updates/update-required-banner';
import { useAiAssistEligibility } from '@/hooks/use-ai-assist-eligibility';
import { useAppUpdate } from '@/hooks/use-app-update';
import { useMobileAppUpdateRequired } from '@/hooks/use-mobile-app-update-required';
import { useWhatsNewReleaseNotes } from '@/hooks/use-whats-new-release-notes';
import { EXPANDABLE_SHEET_MEDIUM_DETENT } from '@/components/sheets/native-sheet';
import { useAfterInteractions } from '@/hooks/use-after-interactions';
import { hideSplashScreen, holdSplashScreen } from '@/lib/splash-screen';

export const unstable_settings = { initialRouteName: 'index' };

holdSplashScreen();

function SpinnerScreen() {
  const { colors } = useTheme();
  return (
    <View style={[styles.screen, { backgroundColor: colors.bg }]}>
      <ActivityIndicator color={colors.teal} size="large" />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});

// StatusBar and navigation bar appearance must be inside AppProviders to access ThemeContext.
function DeferredRootEffects() {
  const ready = useAfterInteractions();

  if (!ready) return null;

  return <RootEffects />;
}

function RootEffects() {
  const familyView = useFamilyView();
  const whatsNew = useWhatsNewReleaseNotes();
  const appUpdateRequired = useMobileAppUpdateRequired();
  useAppUpdate();

  // Same server-derived truth MessageInput gates its own AI buttons on
  // (org has AI configured + profile kind + PostHog rollout) — see
  // AiAssistService.getEligibility. A release note flagged
  // requiresAiAssistEligibility only shows once this says the profile can
  // actually use at least one of the capabilities it announces.
  const orgId = (familyView.account?.org_id as string | undefined) ?? null;
  const profileId = (familyView.profile?.id as string | undefined) ?? null;
  const aiAssistEligibility = useAiAssistEligibility({ orgId, profileId });
  const isWhatsNewEligible =
    !whatsNew.releaseNotes.requiresAiAssistEligibility ||
    aiAssistEligibility.enableAiRefine ||
    aiAssistEligibility.enableAiSuggestedReplies;

  return (
    <>
      <WhatsNewModal
        visible={whatsNew.shouldShow && isWhatsNewEligible}
        releaseNotes={whatsNew.releaseNotes}
        onDismiss={whatsNew.dismiss}
      />
      <UpdateRequiredBanner
        visible={appUpdateRequired.shouldShow}
        message={appUpdateRequired.message}
        storeUrl={appUpdateRequired.storeUrl}
        onDismiss={appUpdateRequired.dismiss}
      />
    </>
  );
}

function RootContent() {
  const { isDark, colors } = useTheme();
  const { loading } = useAuth();

  // Auth bootstrap reads the stored session locally, so this resolves quickly;
  // until then the native splash stays up instead of the spinner below.
  useEffect(() => {
    if (!loading) hideSplashScreen();
  }, [loading]);

  if (loading) {
    return <SpinnerScreen />;
  }

  return (
    <>
      {/*
        SystemBars (expo-edge-to-edge) manages BOTH the status bar AND the
        Android gesture navigation bar appearance in one place.
          style="light" → light icons/handles  (use on dark backgrounds)
          style="dark"  → dark icons/handles   (use on light backgrounds)
        The navigation bar background color comes from the React Native content
        rendered behind it (the tab bar's tabBarBackground), not from this component.
      */}
      <SystemBars style={isDark ? 'light' : 'dark'} />
      <ReferralFlowBoundary />
      <ScreenTracker />
      <AppLifecycleTracker />
      <PresenceTracker />
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="index" options={{ animation: 'none' }} />
        <Stack.Screen name="(app)" options={{ animation: 'none' }} />
        <Stack.Screen name="(auth)" options={{ animation: 'none' }} />
        <Stack.Screen
          name="sheet"
          options={{
            presentation: 'formSheet',
            sheetAllowedDetents: 'fitToContents',
            sheetGrabberVisible: true,
            sheetExpandsWhenScrolledToEdge: false,
            contentStyle: { backgroundColor: colors.card },
          }}
        />
        {/* Full-screen sheets: large detent from the first frame (see NATIVE_SHEET_FULL_ROUTE). */}
        <Stack.Screen
          name="sheet-full"
          options={{
            presentation: 'formSheet',
            sheetAllowedDetents: [1],
            sheetGrabberVisible: true,
            sheetExpandsWhenScrolledToEdge: false,
            contentStyle: { backgroundColor: colors.card },
          }}
        />
        {/* Expandable sheets: open at the medium detent, drag up to full (see NATIVE_SHEET_EXPANDABLE_ROUTE). */}
        <Stack.Screen
          name="sheet-expandable"
          options={{
            presentation: 'formSheet',
            sheetAllowedDetents: [EXPANDABLE_SHEET_MEDIUM_DETENT, 1],
            sheetInitialDetentIndex: 0,
            sheetGrabberVisible: true,
            // Scrolling the panel's content at the medium detent grows the sheet first.
            sheetExpandsWhenScrolledToEdge: true,
            contentStyle: { backgroundColor: colors.card },
          }}
        />
      </Stack>
      <DeferredRootEffects />
      <PortalHost />
    </>
  );
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <AppProviders>
          <RootContent />
        </AppProviders>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
