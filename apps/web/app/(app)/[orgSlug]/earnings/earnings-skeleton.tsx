import { Skeleton } from '@iconicedu/ui-web';

import { LoadingRegion } from '@iconicedu/web/components/admin/admin-skeletons';

/** Tutor earnings: the month, its five totals, then the lessons. */
export function EarningsSkeleton() {
  return (
    <LoadingRegion label="Loading earnings…" className="gap-4">
      <Skeleton className="h-7 w-40 rounded-lg" />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {Array.from({ length: 5 }).map((_, index) => (
          <div key={index} className="flex flex-col gap-2 rounded-md border p-3">
            <Skeleton className="h-3 w-16 rounded-md" />
            <Skeleton className="h-6 w-20 max-w-full rounded-md" />
          </div>
        ))}
      </div>
      <Skeleton className="mt-2 h-5 w-24 rounded-md" />
      <div className="divide-y rounded-md border">
        {Array.from({ length: 5 }).map((_, index) => (
          <div key={index} className="flex items-center gap-4 px-3 py-3">
            <Skeleton className="h-4 w-20 shrink-0 rounded-md" />
            <div className="min-w-0 flex-1">
              <Skeleton className="h-4 w-40 max-w-full rounded-md" />
            </div>
            <Skeleton className="hidden h-4 w-24 shrink-0 rounded-md sm:block" />
            <Skeleton className="h-4 w-16 shrink-0 rounded-md" />
          </div>
        ))}
      </div>
    </LoadingRegion>
  );
}
