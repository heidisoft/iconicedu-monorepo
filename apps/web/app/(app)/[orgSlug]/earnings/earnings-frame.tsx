import type { ReactNode } from 'react';
import { Wallet } from 'lucide-react';

import { PageIcon } from '@iconicedu/web/components/admin/page-icon';
import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { ExperimentalBillingNotice } from '@iconicedu/web/components/payments/experimental-billing-notice';

/** The page's header, heading and width, the same while loading and once loaded. */
export function EarningsFrame({ children }: { children: ReactNode }) {
  return (
    <AdminPageShell title="Earnings" className="max-w-6xl">
      <AdminPageHeading
        title="Your earnings"
        description="Estimated pay from your rate and lesson minutes. Payable lessons are ready to pay; lessons paid on collection wait for the family’s payment."
        icon={
          <PageIcon icon={Wallet} accent="bg-accent-lime text-accent-lime-foreground" />
        }
      />
      <ExperimentalBillingNotice audience="tutor" />
      {children}
    </AdminPageShell>
  );
}
