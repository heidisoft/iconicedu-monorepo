'use client';

import { useMemo } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@iconicedu/ui-web';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { billingOperationsApi } from '@iconicedu/web/lib/billing/billing-operations.api';
import {
  billingStaffAreaApi,
  type BillingStaffOps,
} from '@iconicedu/web/lib/billing/billing-staff-area.api';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import { ActivationPanel } from './activation-panel';
import { DocumentsPanel } from './documents-panel';
import { EnrollmentToolsPanel } from './enrollment-tools-panel';
import { LegacyPaymentsPanel } from './legacy-payments-panel';
import { RefundsPanel } from './refunds-panel';
import { ReviewPanel } from './review-panel';
import { StaffBookingPanel } from './staff-booking-panel';
import { PastDuePanel } from './past-due-panel';
import { TutorRatesPanel } from './tutor-rates-panel';
import { TutorEarningsPanel } from './tutor-earnings-panel';
import {
  ExceptionQueuePanel,
  FamiliesPanel,
  OverviewPanel,
  PaymentsReceivedPanel,
  PayoutsPanel,
  ReportsPanel,
} from './staff-area-panels';

const TABS = [
  { value: 'overview', label: 'Overview', Panel: OverviewPanel },
  { value: 'exceptions', label: 'Exception queue', Panel: ExceptionQueuePanel },
  { value: 'families', label: 'Families', Panel: FamiliesPanel },
  { value: 'payments', label: 'Payments received', Panel: PaymentsReceivedPanel },
  { value: 'payouts', label: 'Payouts to bank', Panel: PayoutsPanel },
  { value: 'review', label: 'Month-end review', Panel: ReviewPanel },
  { value: 'documents', label: 'Bills and top-ups', Panel: DocumentsPanel },
  { value: 'refunds', label: 'Refunds', Panel: RefundsPanel },
  { value: 'reports', label: 'Reports', Panel: ReportsPanel },
  { value: 'activation', label: 'Classroom activation', Panel: ActivationPanel },
  { value: 'legacy', label: 'Legacy payment links', Panel: LegacyPaymentsPanel },
  { value: 'tools', label: 'Classroom tools', Panel: EnrollmentToolsPanel },
  { value: 'booking', label: 'Book for a family', Panel: StaffBookingPanel },
  { value: 'past-due', label: 'Past due', Panel: PastDuePanel },
] as const;

/** Staff billing operations; each tab loads its data only when opened. */
export function BillingOperations({
  orgId,
  api,
}: {
  orgId: string;
  /** Test seam; defaults to the signed-in API client. */
  api?: BillingStaffOps;
}) {
  const ops = useMemo<BillingStaffOps>(() => {
    if (api) return api;
    const client = createApiClient(createSupabaseBrowserClient());
    return {
      ...billingOperationsApi(client, orgId),
      ...billingStaffAreaApi(client, orgId),
    };
  }, [api, orgId]);
  return (
    <Tabs defaultValue="overview" className="space-y-4">
      <TabsList className="flex h-auto flex-wrap">
        {TABS.map((tab) => (
          <TabsTrigger key={tab.value} value={tab.value}>
            {tab.label}
          </TabsTrigger>
        ))}
        <TabsTrigger value="tutor-rates">Tutor rates</TabsTrigger>
        <TabsTrigger value="tutor-earnings">Tutor earnings</TabsTrigger>
      </TabsList>
      {TABS.map(({ value, Panel }) => (
        <TabsContent key={value} value={value}>
          <Panel ops={ops} />
        </TabsContent>
      ))}
      <TabsContent value="tutor-rates">
        <TutorRatesPanel orgId={orgId} />
      </TabsContent>
      <TabsContent value="tutor-earnings">
        <TutorEarningsPanel orgId={orgId} />
      </TabsContent>
    </Tabs>
  );
}
