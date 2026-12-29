import { Skeleton } from '@iconicedu/ui-web';

import { LoadingRegion } from '@iconicedu/web/components/admin/admin-skeletons';
import { BILLING_SECTION } from './billing-ui';

/** Family billing: what is owed, then credit and history beside how the family pays. */
export function FamilyBillingSkeleton() {
  return (
    <LoadingRegion
      label="Loading billing…"
      className="mx-auto w-full max-w-[80rem] gap-4"
    >
      <div className={`${BILLING_SECTION} flex items-center gap-4 py-4 sm:py-4`}>
        <Skeleton className="size-10 shrink-0 rounded-full" />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <Skeleton className="h-7 w-64 max-w-full rounded-lg" />
          <Skeleton className="h-4 w-40 max-w-full rounded-md" />
        </div>
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-[13fr_7fr]">
        <div className="flex min-w-0 flex-col gap-4">
          <div className={`${BILLING_SECTION} flex flex-col gap-3`}>
            <Skeleton className="h-4 w-28 rounded-md" />
            <Skeleton className="h-9 w-32 rounded-lg" />
            <Skeleton className="h-4 w-full rounded-md" />
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {Array.from({ length: 4 }).map((_, tile) => (
                <Skeleton key={tile} className="h-20 w-full rounded-2xl" />
              ))}
            </div>
            <Skeleton className="h-24 w-full rounded-2xl" />
          </div>
          <div className={`${BILLING_SECTION} flex flex-col gap-3`}>
            <Skeleton className="h-5 w-20 rounded-md" />
            <Skeleton className="h-9 w-72 max-w-full rounded-full" />
            <Skeleton className="h-10 w-full rounded-lg" />
            <Skeleton className="h-10 w-full rounded-lg" />
          </div>
        </div>
        <div className={`${BILLING_SECTION} flex flex-col gap-3`}>
          <Skeleton className="h-5 w-28 rounded-md" />
          <Skeleton className="h-24 w-full rounded-2xl" />
          <Skeleton className="h-24 w-full rounded-2xl" />
        </div>
      </div>
    </LoadingRegion>
  );
}
