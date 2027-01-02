'use client';

import { useMemo } from 'react';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { billingOperationsApi } from '@iconicedu/web/lib/billing/billing-operations.api';
import {
  billingStaffAreaApi,
  type BillingStaffOps,
} from '@iconicedu/web/lib/billing/billing-staff-area.api';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import type { BillingActionPermissions } from '@iconicedu/web/lib/admin/admin-permissions';
import { BillingActionsProvider } from './billing-actions';
import { resolveBillingSection, type BillingOperationSection } from './billing-sections';
import { ActivationPanel } from './activation-panel';
import { DocumentsPanel } from './documents-panel';
import { EnrollmentToolsPanel } from './enrollment-tools-panel';
import { GradeChangesPanel } from './grade-changes-panel';
import { LegacyPaymentsPanel } from './legacy-payments-panel';
import { RefundsPanel } from './refunds-panel';
import { ReviewPanel } from './review-panel';
import { StaffBookingPanel } from './staff-booking-panel';
import { PastDuePanel } from './past-due-panel';
import { TutorRatesPanel } from './tutor-rates-panel';
import {
  TutorCoverUpsPanel,
  TutorEarningsPanel,
  TutorMarginPanel,
  TutorPayoutsPanel,
} from './tutor-earnings-panel';
import { TutorOffersPanel } from './class-offers-panel';
import {
  ExceptionQueuePanel,
  FamiliesPanel,
  OverviewPanel,
  PaymentsReceivedPanel,
  PayoutsPanel,
  ReportsPanel,
} from './staff-area-panels';

/** Every section's panel; staff operations take `ops`, tutor ones load their own data. */
const OPERATION_PANELS = {
  overview: OverviewPanel,
  exceptions: ExceptionQueuePanel,
  'past-due': PastDuePanel,
  families: FamiliesPanel,
  booking: StaffBookingPanel,
  documents: DocumentsPanel,
  payments: PaymentsReceivedPanel,
  refunds: RefundsPanel,
  legacy: LegacyPaymentsPanel,
  review: ReviewPanel,
  payouts: PayoutsPanel,
  reports: ReportsPanel,
  activation: ActivationPanel,
  'grade-changes': GradeChangesPanel,
  tools: EnrollmentToolsPanel,
} satisfies Partial<Record<BillingOperationSection, unknown>>;

const TUTOR_PANELS = {
  'tutor-rates': TutorRatesPanel,
  'tutor-earnings': TutorEarningsPanel,
  'tutor-cover-ups': TutorCoverUpsPanel,
  'tutor-payouts': TutorPayoutsPanel,
  'tutor-margin': TutorMarginPanel,
  proposals: TutorOffersPanel,
} satisfies Partial<Record<BillingOperationSection, unknown>>;

/** Staff billing operations; only the selected section loads its data. */
export function BillingOperations({
  orgId,
  section,
  api,
  actions,
}: {
  orgId: string;
  section?: string;
  /** Test seam; defaults to the signed-in API client. */
  api?: BillingStaffOps;
  /** What the caller may do; omitted, every action shows (the API still decides). */
  actions?: BillingActionPermissions;
}) {
  const ops = useMemo<BillingStaffOps>(() => {
    if (api) return api;
    const client = createApiClient(createSupabaseBrowserClient());
    return {
      ...billingOperationsApi(client, orgId),
      ...billingStaffAreaApi(client, orgId),
    };
  }, [api, orgId]);

  const active = resolveBillingSection(section);
  const panel =
    active in TUTOR_PANELS
      ? (() => {
          const TutorPanel = TUTOR_PANELS[active as keyof typeof TUTOR_PANELS];
          return <TutorPanel key={active} orgId={orgId} />;
        })()
      : (() => {
          const Panel = OPERATION_PANELS[active as keyof typeof OPERATION_PANELS];
          return <Panel key={active} ops={ops} />;
        })();
  return actions ? (
    <BillingActionsProvider value={actions}>{panel}</BillingActionsProvider>
  ) : (
    panel
  );
}
