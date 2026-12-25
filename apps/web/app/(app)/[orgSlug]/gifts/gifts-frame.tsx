import type { ReactNode } from 'react';
import { Skeleton } from '@iconicedu/ui-web';
import { LoadingRegion } from '@iconicedu/web/components/admin/admin-skeletons';

/** The page heading and width, the same while loading and once loaded. */
export function GiftsFrame({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-4 md:p-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Gifts</h1>
        <p className="text-sm text-muted-foreground">
          Cards and gifts between families and tutors, sent through the academy and
          answered with a thank-you note.
        </p>
      </div>
      {children}
    </main>
  );
}

/** The tabs, then two cards side by side. */
export function GiftsSkeleton() {
  return (
    <LoadingRegion label="Loading gifts…" className="gap-4">
      <Skeleton className="h-9 w-48 rounded-lg" />
      <div className="grid gap-4 md:grid-cols-2">
        <Skeleton className="h-56 rounded-3xl" />
        <Skeleton className="h-56 rounded-3xl" />
      </div>
    </LoadingRegion>
  );
}
