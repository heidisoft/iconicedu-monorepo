'use client';

import * as React from 'react';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { useSidebar } from '@iconicedu/ui-web';
import { ResponsiveDialog } from '@iconicedu/ui-web/components/shared/responsive-dialog';

import { BookingSkeleton } from '@iconicedu/web/app/(app)/[orgSlug]/book/booking-skeleton';
import {
  closeBookingDialog,
  openBookingDialog,
} from '@iconicedu/web/lib/booking/booking-dialog-url';

const BookingFlow = dynamic(
  () =>
    import('@iconicedu/web/app/(app)/[orgSlug]/book/booking-flow').then(
      (module) => module.BookingFlow,
    ),
  { loading: () => <BookingSkeleton /> },
);

/**
 * Opens booking over the current page for a plain click on any link to the booking
 * page (menu, home, Explore Classes). Opening the link in a new tab still works.
 */
function useBookingLinks(bookPath: string, enabled: boolean) {
  React.useEffect(() => {
    if (!enabled) return;
    const onClick = (event: MouseEvent) => {
      if (
        event.button ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const link = (event.target as Element | null)?.closest?.('a[href]');
      if (!(link instanceof HTMLAnchorElement) || link.target === '_blank') return;
      const url = new URL(link.href);
      if (url.origin !== window.location.origin || url.pathname !== bookPath) return;
      // Next's links leave a click alone once its default is prevented.
      event.preventDefault();
      openBookingDialog({ subjectId: url.searchParams.get('subject') });
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [bookPath, enabled]);
}

/** Booking in a dialog. After sign-up it follows the last step, in the same place. */
export function BookingDialog({
  orgId,
  orgSlug,
  enabled,
  learner,
}: {
  orgId: string;
  orgSlug: string;
  /** A guardian who can book and has finished the sign-up steps. */
  enabled: boolean;
  /** The first student the family added, chosen to begin with. */
  learner: { id: string; firstName: string | null } | null;
}) {
  const searchParams = useSearchParams();
  const { setOpenMobile } = useSidebar();
  const open = enabled && searchParams.has('booking');
  const fromSignup = searchParams.get('from') === 'signup';
  useBookingLinks(`/${orgSlug}/book`, enabled);

  React.useEffect(() => {
    if (open) setOpenMobile(false);
  }, [open, setOpenMobile]);

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) closeBookingDialog();
      }}
      title={
        fromSignup
          ? `Next, book ${learner?.firstName ? `${learner.firstName}'s` : 'your'} first class`
          : 'Book a class'
      }
      description={
        fromSignup
          ? 'Pick a subject and a weekly time to finish setting up.'
          : 'Find a weekly time with a tutor and book it.'
      }
      dialogContentClassName="h-[85vh] max-w-[calc(100vw-32px)] p-0 sm:max-w-[920px]"
      drawerContentClassName="flex h-[85vh] w-full max-w-none flex-col overflow-clip rounded-t-xl p-0 before:inset-0 before:rounded-t-xl"
      dialogHeaderClassName="p-6"
      drawerHeaderClassName="items-start"
      containerClassName="h-full min-w-0 flex-1"
      bodyClassName="min-w-0 overflow-y-auto overflow-x-hidden px-4 pb-6 sm:px-6"
      // A stray click outside must not lose the booking; Close and Escape still do.
      dialogContentProps={{ onInteractOutside: (event) => event.preventDefault() }}
    >
      {open ? (
        <BookingFlow
          orgId={orgId}
          orgSlug={orgSlug}
          inDialog
          firstLearnerId={learner?.id}
        />
      ) : null}
    </ResponsiveDialog>
  );
}
