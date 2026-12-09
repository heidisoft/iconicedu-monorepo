'use client';

import { useMemo } from 'react';
import { AdminSectionNav } from '@iconicedu/web/components/admin/admin-section-nav';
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

const OPERATIONS = [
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

const TUTOR_SECTIONS = [
  { value: 'tutor-rates', label: 'Tutor rates', Panel: TutorRatesPanel },
  { value: 'tutor-earnings', label: 'Tutor earnings', Panel: TutorEarningsPanel },
] as const;

const SECTIONS = [...OPERATIONS, ...TUTOR_SECTIONS].map(({ value, label }) => ({
  id: value,
  label,
}));

/** Staff billing operations; only the selected section loads its data. */
export function BillingOperations({
  orgId,
  basePath,
  section,
  api,
}: {
  orgId: string;
  basePath: string;
  section?: string;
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

  const tutorSection = TUTOR_SECTIONS.find(({ value }) => value === section);
  const operation = OPERATIONS.find(({ value }) => value === section) ?? OPERATIONS[0];
  const Panel = operation.Panel;

  return (
    <>
      <AdminSectionNav
        label="Billing operations"
        sections={SECTIONS}
        activeSection={tutorSection?.value ?? operation.value}
        basePath={basePath}
      />
      {tutorSection ? (
        <tutorSection.Panel key={tutorSection.value} orgId={orgId} />
      ) : (
        <Panel key={operation.value} ops={ops} />
      )}
    </>
  );
}
