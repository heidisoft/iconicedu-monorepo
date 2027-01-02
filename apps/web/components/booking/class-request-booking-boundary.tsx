'use client';

import * as React from 'react';
import type { ReactNode } from 'react';

import { ClassRequestBookingProvider } from '@iconicedu/ui-web';

/**
 * With booking on for the organization, class requests are made from the
 * booking page: every Explore Classes trigger under this boundary leads parents
 * there (other roles keep their fallback link) instead of opening the request
 * dialog. With booking off, the dialog works as before.
 */
export function ClassRequestBookingBoundary({
  enabled,
  bookPath,
  children,
}: {
  enabled: boolean;
  /** The org's booking page, such as /acme/book. */
  bookPath: string;
  children: ReactNode;
}) {
  const value = React.useMemo(() => (enabled ? { bookPath } : null), [bookPath, enabled]);
  return (
    <ClassRequestBookingProvider value={value}>{children}</ClassRequestBookingProvider>
  );
}
