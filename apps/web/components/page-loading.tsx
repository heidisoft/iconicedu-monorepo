import { DashboardHeader, Skeleton } from '@iconicedu/ui-web';

import { LoadingRegion } from '@iconicedu/web/components/admin/admin-skeletons';

/**
 * The fallback while any app page loads its data: the page header and a neutral
 * skeleton inside the layout, so the sidebar stays put instead of the whole
 * screen blanking. Pages with a better-shaped skeleton add their own `loading.tsx`.
 */
export function PageLoading({
  title,
  variant = 'page',
}: {
  title?: string;
  /** `chat` for a conversation: message bubbles over a composer. */
  variant?: 'page' | 'chat';
}) {
  if (variant === 'chat') return <ChatLoading title={title} />;
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <DashboardHeader title={title} />
      <main className="flex w-full min-w-0 max-w-[100rem] flex-1 flex-col self-center p-4 sm:p-6 lg:p-8">
        <LoadingRegion className="gap-6">
          <div className="flex flex-col gap-2">
            <Skeleton className="h-8 w-56 rounded-lg" />
            <Skeleton className="h-4 w-80 max-w-full rounded-md" />
          </div>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 3 }).map((_, index) => (
              <div key={index} className="rounded-xl border bg-card p-5">
                <Skeleton className="h-4 w-28 rounded-md" />
                <Skeleton className="mt-3 h-7 w-20 rounded-lg" />
                <Skeleton className="mt-3 h-3 w-40 rounded-md" />
              </div>
            ))}
          </div>
          <div className="overflow-hidden rounded-xl border bg-card">
            {Array.from({ length: 5 }).map((_, index) => (
              <div
                key={index}
                className="flex items-center gap-4 border-b px-5 py-4 last:border-b-0"
              >
                <Skeleton className="size-9 shrink-0 rounded-full" />
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <Skeleton className="h-4 w-48 max-w-full rounded-md" />
                  <Skeleton className="h-3 w-72 max-w-full rounded-md" />
                </div>
              </div>
            ))}
          </div>
        </LoadingRegion>
      </main>
    </div>
  );
}

const BUBBLES = [
  { mine: false, width: 'w-64' },
  { mine: false, width: 'w-80' },
  { mine: true, width: 'w-56' },
  { mine: false, width: 'w-72' },
  { mine: true, width: 'w-80' },
  { mine: true, width: 'w-40' },
];

function ChatLoading({ title }: { title?: string }) {
  return (
    <div className="flex h-[calc(100vh-1.0rem)] flex-col">
      <DashboardHeader title={title} />
      <LoadingRegion label="Loading conversation…" className="flex-1 overflow-hidden">
        <div className="flex items-center gap-3 border-b px-4 py-3 lg:px-6">
          <Skeleton className="size-9 rounded-full" />
          <div className="flex flex-col gap-1.5">
            <Skeleton className="h-4 w-40 rounded-md" />
            <Skeleton className="h-3 w-24 rounded-md" />
          </div>
        </div>
        <div className="flex flex-1 flex-col justify-end gap-4 px-4 py-6 lg:px-6">
          {BUBBLES.map(({ mine, width }, index) => (
            <div
              key={index}
              className={`flex items-end gap-2 ${mine ? 'flex-row-reverse' : ''}`}
            >
              {!mine && <Skeleton className="size-8 shrink-0 rounded-full" />}
              <Skeleton className={`h-12 max-w-[70%] rounded-2xl ${width}`} />
            </div>
          ))}
        </div>
        <div className="border-t px-4 py-3 lg:px-6">
          <Skeleton className="h-11 w-full rounded-xl" />
        </div>
      </LoadingRegion>
    </div>
  );
}
