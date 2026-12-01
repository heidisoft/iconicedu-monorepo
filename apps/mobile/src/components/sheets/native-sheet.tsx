import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { nativeSheetStore } from '@/lib/sheets/native-sheet-store';

export const NATIVE_SHEET_ROUTE = '/sheet';
/**
 * Same route body, registered with the large detent up front. Full-screen
 * sheets must be presented at that size from the first frame: starting as
 * fit-to-content and switching detents afterwards laid tall forms (e.g. the
 * class request) out at their full content height, clipping the bottom and
 * leaving their scroll view unable to scroll.
 */
export const NATIVE_SHEET_FULL_ROUTE = '/sheet-full';

/**
 * Presents its children in the platform's own sheet (iOS sheet presentation,
 * Android bottom sheet) through the `/sheet` form-sheet route: system dimming,
 * grabber, drag-to-dismiss and spring, sized to the content.
 *
 * Use it like a Modal: `visible` opens and closes it, `onClose` fires when the
 * person dismisses it themselves. Children keep the caller's state and
 * callbacks. Nested native sheets push another route and restore their parent
 * when dismissed. Do not place one inside a React Native Modal.
 */
export function NativeSheet({
  visible,
  onClose,
  onDidDismiss,
  dismissible = true,
  fullScreen = false,
  testID,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  /** After the sheet has fully gone, whatever closed it. */
  onDidDismiss?: () => void;
  dismissible?: boolean;
  /** Use the largest native detent for scrollable editors and pickers. */
  fullScreen?: boolean;
  testID?: string;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const content = testID ? (
    <View testID={testID} style={fullScreen ? { flex: 1 } : undefined}>
      {children}
    </View>
  ) : (
    children
  );
  const keyRef = useRef<number | null>(null);
  const latest = useRef({
    children: content,
    dismissible,
    fullScreen,
    onClose,
    onDidDismiss,
  });
  latest.current = { children: content, dismissible, fullScreen, onClose, onDidDismiss };

  // Stream fresh content (and callbacks) to the sheet on every render.
  useLayoutEffect(() => {
    if (keyRef.current === null) return;
    nativeSheetStore.update(keyRef.current, {
      node: content,
      dismissible,
      fullScreen,
      onUserDismiss: () => latest.current.onClose(),
      onDidDismiss: () => latest.current.onDidDismiss?.(),
    });
  });

  useEffect(() => {
    if (visible && keyRef.current === null) {
      keyRef.current = nativeSheetStore.open(
        {
          node: latest.current.children,
          dismissible: latest.current.dismissible,
          fullScreen: latest.current.fullScreen,
          onUserDismiss: () => latest.current.onClose(),
          onDidDismiss: () => latest.current.onDidDismiss?.(),
          onGone: () => {
            keyRef.current = null;
          },
        },
        {
          push: (key) =>
            router.push({
              pathname: latest.current.fullScreen
                ? NATIVE_SHEET_FULL_ROUTE
                : NATIVE_SHEET_ROUTE,
              params: { sheetKey: String(key) },
            } as never),
          back: (count) => (count && count > 1 ? router.dismiss(count) : router.back()),
        },
      );
    } else if (!visible && keyRef.current !== null) {
      nativeSheetStore.close(keyRef.current);
    }
  }, [visible, router]);

  // Unmounting the owner closes its sheet.
  useEffect(
    () => () => {
      if (keyRef.current !== null) nativeSheetStore.close(keyRef.current);
    },
    [],
  );

  return null;
}
