import { Skeleton } from '@iconicedu/ui-web';

import { LoadingRegion } from '@iconicedu/web/components/admin/admin-skeletons';

/** The notification tabs over dated groups of activity rows. */
export function NotificationsSkeleton() {
  return (
    <LoadingRegion label="Loading notifications…" className="gap-2">
      <div className="flex items-center justify-between gap-4">
        <Skeleton className="h-9 w-56 rounded-full" />
        <Skeleton className="hidden h-8 w-32 rounded-full sm:block" />
      </div>
      {[3, 4].map((rows, group) => (
        <div key={group} className="flex flex-col gap-5 p-4">
          <Skeleton className="h-3 w-20 rounded-md" />
          {Array.from({ length: rows }).map((_, index) => (
            <div key={index} className="flex items-start gap-3">
              <Skeleton className="size-9 shrink-0 rounded-full" />
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <Skeleton className="h-4 w-72 max-w-full rounded-md" />
                <Skeleton className="h-3 w-48 max-w-full rounded-md" />
              </div>
              <Skeleton className="h-3 w-12 shrink-0 rounded-md" />
            </div>
          ))}
        </div>
      ))}
    </LoadingRegion>
  );
}
