import { Skeleton } from '@iconicedu/ui-web';

import { LoadingRegion } from '@iconicedu/web/components/admin/admin-skeletons';

/** Where the placeholder lessons sit in each day: rows down, rows tall. */
const DAY_EVENTS: Array<Array<[top: number, height: number]>> = [
  [],
  [
    [3, 2],
    [9, 2],
  ],
  [[6, 3]],
  [
    [2, 2],
    [11, 2],
  ],
  [[8, 2]],
  [[4, 3]],
  [],
];
const ROW_REM = 2;

/** The calendar toolbar over a week of half-hour rows, the default view. */
export function CalendarSkeleton() {
  return (
    <LoadingRegion label="Loading calendar…" className="min-h-0 flex-1 overflow-hidden">
      <div className="flex items-center justify-between border-b p-4">
        <div className="flex items-center gap-6">
          <Skeleton className="h-11 w-11" />
          <div className="flex flex-col gap-1.5">
            <Skeleton className="h-4 w-32 rounded-md" />
            <Skeleton className="h-3 w-40 rounded-md" />
          </div>
        </div>
        <div className="flex items-center gap-2">
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton
              key={index}
              className={index === 3 ? 'hidden size-9 sm:block' : 'size-9'}
            />
          ))}
        </div>
      </div>
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="w-20 shrink-0 pt-20">
          {Array.from({ length: 10 }).map((_, index) => (
            <div key={index} className="flex h-16 justify-end pr-3">
              <Skeleton className="h-3 w-10 rounded-md" />
            </div>
          ))}
        </div>
        {DAY_EVENTS.map((events, day) => (
          <div key={day} className="flex min-w-[75px] flex-1 flex-col border-l">
            <div className="flex h-20 shrink-0 flex-col items-center justify-center gap-2 border-b">
              <Skeleton className="h-3 w-8 rounded-md" />
              <Skeleton className="size-8 rounded-full" />
            </div>
            <div className="relative flex-1">
              {events.map(([top, height]) => (
                <Skeleton
                  key={top}
                  className="absolute inset-x-1 rounded-lg"
                  style={{ top: `${top * ROW_REM}rem`, height: `${height * ROW_REM}rem` }}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
    </LoadingRegion>
  );
}
