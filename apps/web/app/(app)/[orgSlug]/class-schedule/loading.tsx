import { DashboardHeader } from '@iconicedu/ui-web';

import { CalendarSkeleton } from './calendar-skeleton';

export default function Loading() {
  return (
    <div className="flex h-[calc(100vh-3.5rem)] flex-col">
      <DashboardHeader title="Calendar" />
      <CalendarSkeleton />
    </div>
  );
}
