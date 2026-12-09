import { Suspense } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AdminSectionNav } from '@iconicedu/web/components/admin/admin-section-nav';

import { PaymentProvidersSettings } from '@iconicedu/web/app/(app)/[orgSlug]/admin/settings/payments/payment-providers-settings';
import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import {
  enablePaymentProviders,
  enableStripeTax,
  enableTutoringBooking,
} from '@iconicedu/web/flags';
import { requireAdminOrgContext } from '@iconicedu/web/lib/admin/require-admin-org-context';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { BillingAudit } from './billing-audit';
import { BillingSettingsEditor } from './billing-settings-editor';
import { BILLING_SECTIONS } from './payment-settings-sections';

export const metadata: Metadata = {
  title: 'Admin · Payments',
  description: 'How this organization accepts family payments.',
};

export default async function AdminPaymentSettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ section?: string | string[]; stripe?: string | string[] }>;
}) {
  const { orgSlug } = await params;
  const supabase = await createSupabaseServerClient();
  const org = await buildOrgBySlug(supabase, orgSlug);
  if (!org) notFound();

  const adminContext = await requireAdminOrgContext(org.id);
  if (!adminContext.ok) notFound();

  // The API enforces the same flag and billing permission on every call.
  const enabled = await enablePaymentProviders.run({ identify: { orgId: org.id } });
  if (!enabled) notFound();
  // TASK-027: tutoring billing settings only matter once booking is on.
  const tutoringBooking = await enableTutoringBooking.run({
    identify: { orgId: org.id },
  });

  // ADR-009: taking the tax rate from Stripe Tax; the API checks the same flag.
  const stripeTax = tutoringBooking
    ? await enableStripeTax.run({ identify: { orgId: org.id } })
    : false;

  const query = await searchParams;
  const billingSections = tutoringBooking ? BILLING_SECTIONS : [];
  const sections = [
    { id: 'methods', label: 'Payment methods' },
    ...billingSections,
    { id: 'audit', label: 'Audit log' },
  ];
  const selectedBillingSection = query.stripe
    ? undefined
    : billingSections.find(({ id }) => id === query.section);
  const activeSection =
    selectedBillingSection?.id ??
    (!query.stripe && query.section === 'audit' ? 'audit' : 'methods');
  const settingsPath = `/${orgSlug}/admin/settings/payments`;

  return (
    <AdminPageShell title="Payments">
      <AdminPageHeading
        title="Payments"
        description="Choose how families pay your organisation. Changes are recorded in the billing audit log."
      />
      {/* flag-exempt: Navigation for existing payment settings retains their existing gates. */}
      <AdminSectionNav
        label="Payment settings"
        sections={sections}
        activeSection={activeSection}
        basePath={settingsPath}
      />
      {activeSection === 'methods' && (
        <Suspense>
          <PaymentProvidersSettings orgId={org.id} orgSlug={org.slug ?? orgSlug} />
        </Suspense>
      )}
      {selectedBillingSection && (
        <BillingSettingsEditor
          key={selectedBillingSection.id}
          orgId={org.id}
          section={selectedBillingSection.id}
          stripeTax={stripeTax}
        />
      )}
      {activeSection === 'audit' && <BillingAudit orgId={org.id} />}
    </AdminPageShell>
  );
}
