import { Skeleton } from '@iconicedu/ui-web';

import { LoadingRegion } from '@iconicedu/web/components/admin/admin-skeletons';

/** Tutor earnings: the month with its totals, then the lessons. */
export function EarningsSkeleton() {
  return (
    <LoadingRegion label="Loading earnings…" className="gap-6">
      <div className="rounded-2xl border border-border/60 bg-card p-5 shadow-soft">
        <Skeleton className="h-7 w-40 rounded-lg" />
        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Skeleton className="col-span-full h-24 rounded-xl" />
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="h-[4.5rem] rounded-xl" />
          ))}
        </div>
      </div>
      <div className="rounded-2xl border border-border/60 bg-card shadow-soft">
        <div className="space-y-2 border-b border-border/60 px-5 py-4">
          <Skeleton className="h-5 w-32 rounded-md" />
          <Skeleton className="h-4 w-20 rounded-md" />
        </div>
        <div className="divide-y divide-border/60 px-5 py-1">
          {Array.from({ length: 4 }).map((_, index) => (
            <div key={index} className="flex items-start justify-between gap-4 py-3">
              <div className="min-w-0 flex-1 space-y-2">
                <Skeleton className="h-4 w-28 rounded-md" />
                <Skeleton className="h-4 w-56 max-w-full rounded-md" />
              </div>
              <Skeleton className="h-4 w-16 shrink-0 rounded-md" />
            </div>
          ))}
        </div>
      </div>
    </LoadingRegion>
  );
}
