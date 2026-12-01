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
 * Opens at the medium detent and can be dragged (or scrolled) up to full
 * height — the iOS Maps / Mail pattern for rich panels such as classroom info.
 * Registered with both detents up front for the same first-frame reason.
 */
export const NATIVE_SHEET_EXPANDABLE_ROUTE = '/sheet-expandable';
/** The medium detent of an expandable sheet, as a fraction of the screen. */
export const EXPANDABLE_SHEET_MEDIUM_DETENT = 0.6;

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
  expandable = false,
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
  /**
   * Open at the medium detent with the large one a drag away — for rich,
   * scrollable panels that should not take the whole screen at first.
   */
  expandable?: boolean;
  testID?: string;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const content = testID ? (
    <View testID={testID} style={fullScreen || expandable ? { flex: 1 } : undefined}>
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
    expandable,
    onClose,
    onDidDismiss,
  });
  latest.current = {
    children: content,
    dismissible,
    fullScreen,
    expandable,
    onClose,
    onDidDismiss,
  };

  // Stream fresh content (and callbacks) to the sheet on every render.
  useLayoutEffect(() => {
    if (keyRef.current === null) return;
    nativeSheetStore.update(keyRef.current, {
      node: content,
      dismissible,
      fullScreen,
      expandable,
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
          expandable: latest.current.expandable,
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
                : latest.current.expandable
                  ? NATIVE_SHEET_EXPANDABLE_ROUTE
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
