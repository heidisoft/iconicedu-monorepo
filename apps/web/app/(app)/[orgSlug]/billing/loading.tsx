import { DashboardHeader } from '@iconicedu/ui-web';

import { ExperimentalBillingNotice } from '@iconicedu/web/components/payments/experimental-billing-notice';
import { FamilyBillingSkeleton } from './billing-skeleton';

export default function Loading() {
  return (
    <div className="flex flex-1 flex-col">
      <DashboardHeader title="Billing" />
      <main className="flex flex-1 flex-col gap-6 p-4 lg:p-6">
        <ExperimentalBillingNotice audience="family" />
        <FamilyBillingSkeleton />
      </main>
    </div>
  );
}
