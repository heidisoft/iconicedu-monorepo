import { DashboardHeader } from '@iconicedu/ui-web';

import { BookingSkeleton } from './booking-skeleton';

export default function Loading() {
  return (
    <div className="flex flex-1 flex-col">
      <DashboardHeader title="Book a class" />
      <main className="flex flex-1 flex-col gap-6 p-4 lg:p-6">
        <BookingSkeleton page />
      </main>
    </div>
  );
}
