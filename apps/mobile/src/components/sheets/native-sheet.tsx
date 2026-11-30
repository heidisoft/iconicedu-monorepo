import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { useRouter } from 'expo-router';
import { nativeSheetStore } from '@/lib/sheets/native-sheet-store';

export const NATIVE_SHEET_ROUTE = '/sheet';

/**
 * Presents its children in the platform's own sheet (iOS sheet presentation,
 * Android bottom sheet) through the `/sheet` form-sheet route: system dimming,
 * grabber, drag-to-dismiss and spring, sized to the content.
 *
 * Use it like a Modal: `visible` opens and closes it, `onClose` fires when the
 * person dismisses it themselves. Children keep the caller's state and
 * callbacks. Don't use it inside another React Native <Modal>; a route sheet
 * would open behind it.
 */
export function NativeSheet({
  visible,
  onClose,
  onDidDismiss,
  dismissible = true,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  /** After the sheet has fully gone, whatever closed it. */
  onDidDismiss?: () => void;
  dismissible?: boolean;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const keyRef = useRef<number | null>(null);
  const latest = useRef({ children, dismissible, onClose, onDidDismiss });
  latest.current = { children, dismissible, onClose, onDidDismiss };

  // Stream fresh content (and callbacks) to the sheet on every render.
  useLayoutEffect(() => {
    if (keyRef.current === null) return;
    nativeSheetStore.update(keyRef.current, {
      node: children,
      dismissible,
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
          onUserDismiss: () => latest.current.onClose(),
          onDidDismiss: () => latest.current.onDidDismiss?.(),
          onGone: () => {
            keyRef.current = null;
          },
        },
        {
          push: () => router.push(NATIVE_SHEET_ROUTE as never),
          back: () => router.back(),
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
