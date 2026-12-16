import { Card, CardContent, CardHeader, Skeleton } from '@iconicedu/ui-web';

import { LoadingRegion } from '@iconicedu/web/components/admin/admin-skeletons';

/** Placeholder lesson rows: time, title and learner, one action. */
export function LessonRowsSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <>
      {Array.from({ length: rows }).map((_, index) => (
        <div
          key={index}
          className="flex items-center justify-between gap-4 rounded-2xl border px-4 py-3"
        >
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Skeleton className="h-4 w-48 max-w-full rounded-md" />
            <Skeleton className="h-3 w-32 max-w-full rounded-md" />
          </div>
          <Skeleton className="h-8 w-20 shrink-0 rounded-full" />
        </div>
      ))}
    </>
  );
}

/** Family billing: three amounts, then lessons beside the card and autopay. */
export function FamilyBillingSkeleton() {
  return (
    <LoadingRegion label="Loading billing…" className="gap-6">
      <div className="grid gap-4 sm:grid-cols-3">
        {Array.from({ length: 3 }).map((_, index) => (
          <Card key={index}>
            <CardContent className="flex flex-col gap-3">
              <Skeleton className="h-4 w-24 rounded-md" />
              <Skeleton className="h-8 w-28 rounded-lg" />
              <Skeleton className="h-3 w-36 max-w-full rounded-md" />
            </CardContent>
          </Card>
        ))}
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <Card>
          <CardHeader>
            <Skeleton className="h-5 w-40 rounded-md" />
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <LessonRowsSkeleton />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <Skeleton className="h-5 w-28 rounded-md" />
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-4 w-48 max-w-full rounded-md" />
            <Skeleton className="h-9 w-full rounded-full" />
          </CardContent>
        </Card>
      </div>
    </LoadingRegion>
  );
}
