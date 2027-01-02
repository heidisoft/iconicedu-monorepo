import { DashboardHeader } from '@iconicedu/ui-web';

import { NotificationsSkeleton } from './notifications-skeleton';

export default function Loading() {
  return (
    <div className="flex min-h-0 h-screen flex-1 flex-col">
      <DashboardHeader title="Notifications" />
      <div className="p-4 pt-0">
        <NotificationsSkeleton />
      </div>
    </div>
  );
}
