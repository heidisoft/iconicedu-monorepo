'use client';

import * as React from 'react';
import type { ReactNode } from 'react';

import { ClassRequestBookingProvider, type ClassRequestBooking } from '@iconicedu/ui-web';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { bookingApi } from '@iconicedu/web/lib/booking/booking.api';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

type BookingOptionsSource = Pick<ReturnType<typeof bookingApi>, 'options'>;

/**
 * Gives every Explore Classes dialog the subjects a guardian can book now (a
 * tutor teaches them), so those go to booking and only other subjects go
 * through a class request. When booking is off, or the options cannot be
 * read, the dialogs stay request-only.
 */
export function ClassRequestBookingBoundary({
  enabled,
  orgId,
  bookPath,
  api: injectedApi,
  children,
}: {
  enabled: boolean;
  orgId: string;
  /** The org's booking page, such as /acme/book. */
  bookPath: string;
  api?: BookingOptionsSource;
  children: ReactNode;
}) {
  const [value, setValue] = React.useState<ClassRequestBooking | null>(null);

  React.useEffect(() => {
    setValue(null);
    if (!enabled || !orgId) return;
    let active = true;
    const api =
      injectedApi ?? bookingApi(createApiClient(createSupabaseBrowserClient()), orgId);
    void api
      .options()
      .then((options) => {
        if (!active || !options.subjects.length) return;
        setValue({
          subjects: options.subjects.map(({ subjectId, name }) => ({ subjectId, name })),
          bookHref: (subjectId) =>
            subjectId ? `${bookPath}?subject=${encodeURIComponent(subjectId)}` : bookPath,
        });
      })
      // Booking being unavailable leaves the request flow as it was.
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [bookPath, enabled, injectedApi, orgId]);

  return (
    <ClassRequestBookingProvider value={value}>{children}</ClassRequestBookingProvider>
  );
}
