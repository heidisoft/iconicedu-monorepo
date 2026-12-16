import { DashboardHeader } from '@iconicedu/ui-web';

import { FamilyBillingSkeleton } from './billing-skeleton';

export default function Loading() {
  return (
    <div className="flex flex-1 flex-col">
      <DashboardHeader title="Billing" />
      <main className="flex flex-1 flex-col gap-6 p-4 lg:p-6">
        <FamilyBillingSkeleton />
      </main>
    </div>
  );
}
