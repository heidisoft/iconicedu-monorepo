import React, { useEffect, useRef, useSyncExternalStore } from 'react';
import { Platform, View } from 'react-native';
import { Stack, useRouter, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/providers/theme-provider';
import { nativeSheetStore } from '@/lib/sheets/native-sheet-store';
import { EXPANDABLE_SHEET_MEDIUM_DETENT } from '@/components/sheets/native-sheet';

/**
 * A keyed native form-sheet route. Each presentation renders only its owning
 * caller's content, so nested editors retain the panel beneath them.
 */
export default function NativeSheetRoute() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const routerRef = useRef(router);
  routerRef.current = router;
  const { sheetKey } = useLocalSearchParams<{ sheetKey?: string }>();
  const key = Number(sheetKey);
  const getEntry = () => nativeSheetStore.getEntry(key);
  const entry = useSyncExternalStore(nativeSheetStore.subscribe, getEntry, getEntry);

  useEffect(() => {
    // Nothing to show (opened by a link, or closed before it appeared): go away.
    if (!nativeSheetStore.routeDidMount(key)) {
      if (routerRef.current.canGoBack()) routerRef.current.back();
      else routerRef.current.replace('/');
    }
    return () => nativeSheetStore.routeDidUnmount(key);
  }, [key]);

  return (
    <>
      <Stack.Screen
        options={{
          gestureEnabled: entry?.dismissible ?? true,
          sheetAllowedDetents: entry?.fullScreen
            ? [1]
            : entry?.expandable
              ? [EXPANDABLE_SHEET_MEDIUM_DETENT, 1]
              : 'fitToContents',
          // iOS owns the complete sheet silhouette, including floating bottom
          // corners. Android's native sheet needs an explicit Material radius.
          sheetCornerRadius: Platform.OS === 'android' ? 28 : undefined,
          sheetShouldOverflowTopInset: false,
        }}
      />
      <View
        collapsable={false}
        testID="native-sheet-route"
        style={{
          flex: entry?.fullScreen || entry?.expandable ? 1 : undefined,
          // Paint the surface on the native screen (contentStyle), not this
          // measured content view: its frame ends above iOS's bottom safe area.
          paddingTop: Platform.OS === 'android' ? 8 : 20,
          paddingLeft: insets.left,
          paddingRight: insets.right,
          // iOS sizes a fit-to-content sheet above the home indicator itself;
          // adding the inset again left a large gap under the last button.
          paddingBottom:
            Platform.OS === 'ios' && !entry?.fullScreen && !entry?.expandable
              ? 12
              : Math.max(insets.bottom, 12),
        }}
      >
        {/*
          react-native-screens stretches the first scroll view it finds (direct
          children, or the first-subview chain) to the whole form sheet, which
          drew lists over their header and left a gap below. This empty first
          child ends that search, so sheet content keeps its own layout.
        */}
        <View collapsable={false} style={{ height: 0 }} testID="native-sheet-anchor" />
        {/* The installed native stack exposes a system grabber only on iOS. */}
        {Platform.OS === 'android' ? (
          <View
            testID="native-sheet-android-handle"
            accessible={false}
            pointerEvents="none"
            style={{
              width: 32,
              height: 4,
              borderRadius: 2,
              backgroundColor: colors.textMuted,
              alignSelf: 'center',
              marginBottom: 16,
            }}
          />
        ) : null}
        {entry?.node ?? null}
      </View>
    </>
  );
}
