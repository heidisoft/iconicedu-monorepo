import React, { useEffect, useSyncExternalStore } from 'react';
import { View } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/providers/theme-provider';
import { nativeSheetStore } from '@/lib/sheets/native-sheet-store';

/**
 * The single native form-sheet route behind <NativeSheet>. It renders whatever
 * content the current caller streams into the sheet store.
 */
export default function NativeSheetRoute() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const entry = useSyncExternalStore(
    nativeSheetStore.subscribe,
    nativeSheetStore.getEntry,
    nativeSheetStore.getEntry,
  );

  useEffect(() => {
    // Nothing to show (opened by a link, or closed before it appeared): go away.
    if (!nativeSheetStore.routeDidMount()) router.back();
    return () => nativeSheetStore.routeDidUnmount();
  }, [router]);

  return (
    <>
      <Stack.Screen options={{ gestureEnabled: entry?.dismissible ?? true }} />
      <View
        testID="native-sheet-route"
        style={{
          backgroundColor: colors.card,
          paddingTop: 20,
          paddingBottom: Math.max(insets.bottom, 12),
        }}
      >
        {entry?.node ?? null}
      </View>
    </>
  );
}
