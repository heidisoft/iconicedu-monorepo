'use client';

import type { ReactNode } from 'react';
import NextLink from 'next/link';
import { AppLinkProvider } from '@iconicedu/ui-web';

/**
 * Backs ui-web's `AppLink` with `next/link`, so sidebar and other shared navigation
 * is a client-side route change: shared layouts stay mounted and the target's
 * `loading.tsx` shows at once instead of a full page reload.
 */
export function NextAppLinkProvider({ children }: { children: ReactNode }) {
  return <AppLinkProvider component={NextLink}>{children}</AppLinkProvider>;
}
