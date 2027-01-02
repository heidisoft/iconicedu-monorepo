import { DashboardHeader, Skeleton } from '@iconicedu/ui-web';

import { LoadingRegion } from '@iconicedu/web/components/admin/admin-skeletons';

/** The lesson room: a full-height stage with its controls underneath. */
export default function Loading() {
  return (
    <div className="flex h-[calc(100vh-1rem)] flex-col">
      <DashboardHeader />
      <LoadingRegion label="Joining live session…" className="min-h-0 flex-1 gap-4 p-4">
        <Skeleton className="min-h-0 w-full flex-1" />
        <div className="flex justify-center gap-3">
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="size-11 rounded-full" />
          ))}
        </div>
      </LoadingRegion>
    </div>
  );
}
