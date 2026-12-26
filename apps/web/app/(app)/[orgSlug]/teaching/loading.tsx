import { Skeleton } from '@iconicedu/ui-web';

import { TeachingFrame } from './teaching-frame';
import { AvailabilitySkeleton } from './teaching-skeletons';

/** Shaped like Availability, the tab the page opens on. */
export default function Loading() {
  return (
    <TeachingFrame>
      <div className="flex flex-col gap-4">
        <Skeleton className="h-9 w-96 max-w-full rounded-full" />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-6 w-44 rounded-md" />
          <Skeleton className="h-4 w-full max-w-xl rounded-md" />
        </div>
        <AvailabilitySkeleton />
      </div>
    </TeachingFrame>
  );
}
