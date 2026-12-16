import { Skeleton } from '@iconicedu/ui-web';

import { LoadingRegion } from '@iconicedu/web/components/admin/admin-skeletons';

/** Booking: the four steps, with the first one (who is learning) open. */
export function BookingSkeleton() {
  return (
    <LoadingRegion label="Loading booking options…" className="gap-3">
      {Array.from({ length: 4 }).map((_, step) => (
        <div key={step} className="rounded-xl border bg-card">
          <div className="flex min-h-14 items-center gap-3 px-4 py-2.5">
            <Skeleton className="size-7 shrink-0 rounded-full" />
            <Skeleton className="h-4 w-36 rounded-md" />
          </div>
          {step === 0 && (
            <div className="grid gap-2 px-4 pb-4 sm:grid-cols-2">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          )}
        </div>
      ))}
    </LoadingRegion>
  );
}
