import { Card, CardContent, CardHeader, Skeleton } from '@iconicedu/ui-web';

import { LoadingRegion } from '@iconicedu/web/components/admin/admin-skeletons';

/** The tests assigned to a learner: title, test name and status. */
export function AssessmentListSkeleton() {
  return (
    <LoadingRegion label="Loading assessments…" className="gap-2">
      {Array.from({ length: 4 }).map((_, index) => (
        <Card key={index}>
          <CardContent className="flex items-center gap-3 px-4 py-3">
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <Skeleton className="h-4 w-56 max-w-full rounded-md" />
              <Skeleton className="h-3 w-36 max-w-full rounded-md" />
            </div>
            <Skeleton className="h-5 w-16 shrink-0 rounded-full" />
          </CardContent>
        </Card>
      ))}
    </LoadingRegion>
  );
}

/** One assessment: its facts and the button that starts it. */
export function AssessmentDetailSkeleton() {
  return (
    <LoadingRegion label="Loading assessment…">
      <Card>
        <CardHeader className="pb-3">
          <Skeleton className="h-5 w-48 max-w-full rounded-md" />
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-2">
            {Array.from({ length: 3 }).map((_, index) => (
              <Skeleton key={index} className="h-5 w-20 rounded-full" />
            ))}
          </div>
          <Skeleton className="h-9 w-full rounded-full" />
        </CardContent>
      </Card>
    </LoadingRegion>
  );
}

/** Results: the score, the tabs, then one row per skill. */
export function AssessmentResultsSkeleton() {
  return (
    <LoadingRegion label="Loading results…" className="max-w-3xl gap-6">
      <div className="flex items-center gap-4 rounded-xl border bg-card p-6">
        <Skeleton className="size-16 shrink-0" />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <Skeleton className="h-6 w-40 max-w-full rounded-md" />
          <Skeleton className="h-4 w-56 max-w-full rounded-md" />
        </div>
      </div>
      <Skeleton className="h-9 w-64 max-w-full rounded-full" />
      <div className="flex flex-col gap-3">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="flex flex-col gap-3 rounded-xl border bg-card p-4">
            <div className="flex justify-between gap-4">
              <Skeleton className="h-4 w-40 rounded-md" />
              <Skeleton className="h-4 w-12 rounded-md" />
            </div>
            <Skeleton className="h-2 w-full rounded-full" />
          </div>
        ))}
      </div>
    </LoadingRegion>
  );
}

/** Taking a test: progress, one question and its answers. Fills the screen. */
export function QuestionSkeleton() {
  return (
    <div className="min-h-screen bg-background px-4 py-8">
      <LoadingRegion label="Loading assessment…" className="mx-auto max-w-2xl gap-6">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-3 w-28 rounded-md" />
          <Skeleton className="h-2 w-full rounded-full" />
        </div>
        <Skeleton className="h-5 w-24 rounded-full" />
        <Card className="shadow-sm">
          <CardContent className="flex flex-col gap-5 py-6">
            <div className="flex flex-col gap-2">
              <Skeleton className="h-5 w-full rounded-md" />
              <Skeleton className="h-5 w-2/3 rounded-md" />
            </div>
            <div className="flex flex-col gap-2.5">
              {Array.from({ length: 4 }).map((_, index) => (
                <Skeleton key={index} className="h-12 w-full" />
              ))}
            </div>
          </CardContent>
        </Card>
        <Skeleton className="h-9 w-28 self-end rounded-full" />
      </LoadingRegion>
    </div>
  );
}
