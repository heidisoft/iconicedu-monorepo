import { Skeleton } from '@iconicedu/ui-web';

import { LoadingRegion } from '@iconicedu/web/components/admin/admin-skeletons';

/** The first step of booking. `page` adds the heading, before the flow itself loads. */
export function BookingSkeleton({ page = false }: { page?: boolean }) {
  const step = (
    <LoadingRegion
      label="Loading booking options…"
      className="gap-5 rounded-3xl bg-card p-5 shadow-soft sm:p-7"
    >
      <Skeleton className="h-6 w-56 max-w-full rounded-lg" />
      <div className="grid gap-2 sm:grid-cols-2">
        <Skeleton className="h-14 w-full rounded-2xl" />
        <Skeleton className="h-14 w-full rounded-2xl" />
      </div>
    </LoadingRegion>
  );
  if (!page) return step;
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-3 px-1">
        <Skeleton className="h-4 w-16 rounded-md" />
        <Skeleton className="h-8 w-52 max-w-full rounded-lg" />
        <Skeleton className="h-4 w-80 max-w-full rounded-md" />
      </div>
      {step}
    </div>
  );
}
