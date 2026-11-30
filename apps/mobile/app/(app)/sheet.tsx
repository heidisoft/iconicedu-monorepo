import React, { useEffect, useSyncExternalStore } from 'react';
import { Platform, View } from 'react-native';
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
        collapsable={false}
        testID="native-sheet-route"
        style={{
          backgroundColor: colors.card,
          paddingTop: 20,
          // iOS sizes a fit-to-content sheet above the home indicator itself;
          // adding the inset again left a large gap under the last button.
          paddingBottom: Platform.OS === 'ios' ? 12 : Math.max(insets.bottom, 12),
        }}
      >
        {/*
          react-native-screens stretches the first scroll view it finds (direct
          children, or the first-subview chain) to the whole form sheet, which
          drew lists over their header and left a gap below. This empty first
          child ends that search, so sheet content keeps its own layout.
        */}
        <View collapsable={false} style={{ height: 0 }} testID="native-sheet-anchor" />
        {entry?.node ?? null}
      </View>
    </>
  );
}
