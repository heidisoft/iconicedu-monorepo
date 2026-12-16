import { Skeleton } from '@iconicedu/ui-web/ui/skeleton';

const HOME_CARD = 'min-w-0 rounded-3xl bg-card p-5 shadow-soft sm:p-6';

/**
 * Home before its data arrives. The role isn't known yet, so it draws what
 * every Home shares: a greeting, a lead band, the sessions, and two side cards.
 */
export function DashboardHomeSkeleton() {
  return (
    <section
      aria-label="Home loading"
      aria-busy="true"
      className="flex max-w-[80rem] flex-col gap-4"
    >
      <div className="flex flex-col gap-2 px-1 py-2">
        <Skeleton className="h-8 w-56 max-w-full rounded-lg" />
        <Skeleton className="h-4 w-40 rounded-md" />
      </div>

      <div
        className="flex flex-col gap-4 rounded-3xl bg-primary-subtle p-5 sm:flex-row sm:items-center sm:justify-between sm:p-7"
        data-testid="home-skeleton-lead"
      >
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <Skeleton className="h-4 w-28 rounded-md" />
          <Skeleton className="h-7 w-64 max-w-full rounded-lg" />
          <Skeleton className="h-4 w-44 max-w-full rounded-md" />
        </div>
        <Skeleton className="h-11 w-full rounded-full sm:w-36" />
      </div>

      <div className="grid gap-4 lg:grid-cols-[13fr_7fr]">
        <div className={HOME_CARD} data-testid="home-skeleton-sessions">
          <Skeleton className="h-6 w-44 rounded-md" />
          <div className="mt-5 divide-y">
            {Array.from({ length: 4 }).map((_, index) => (
              <div key={index} className="flex items-center gap-4 py-4">
                <Skeleton className="h-4 w-[4.5rem] shrink-0 rounded-md" />
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <Skeleton className="h-4 w-48 max-w-full rounded-md" />
                  <Skeleton className="h-3 w-32 max-w-full rounded-md" />
                </div>
                <Skeleton className="hidden h-9 w-20 shrink-0 rounded-full sm:block" />
              </div>
            ))}
          </div>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <div className={HOME_CARD} data-testid="home-skeleton-glance">
            <Skeleton className="h-6 w-32 rounded-md" />
            <div className="mt-5 flex flex-col gap-4">
              {Array.from({ length: 3 }).map((_, index) => (
                <div key={index} className="flex items-center gap-3">
                  <Skeleton className="size-9 shrink-0 rounded-full" />
                  <div className="min-w-0 flex-1">
                    <Skeleton className="h-4 w-36 max-w-full rounded-md" />
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className={HOME_CARD} data-testid="home-skeleton-shortcuts">
            <Skeleton className="h-6 w-28 rounded-md" />
            <div className="mt-5 grid grid-cols-2 gap-3">
              {Array.from({ length: 4 }).map((_, index) => (
                <Skeleton key={index} className="h-11 w-full" />
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
