import type { ReactNode } from 'react';
import { Wallet } from 'lucide-react';

import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';

/** The page's header, heading and width, the same while loading and once loaded. */
export function EarningsFrame({ children }: { children: ReactNode }) {
  return (
    <AdminPageShell title="Earnings" className="max-w-6xl">
      <AdminPageHeading
        title="Your earnings"
        description="Estimated pay from your rate and lesson minutes. Payable lessons are ready to pay; lessons paid on collection wait for the family’s payment."
        icon={
          <span className="flex size-12 items-center justify-center rounded-2xl bg-accent-lime text-accent-lime-foreground">
            <Wallet className="size-6" />
          </span>
        }
      />
      {children}
    </AdminPageShell>
  );
}
