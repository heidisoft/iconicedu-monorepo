import { Suspense } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { PaymentProvidersSettings } from '@iconicedu/web/app/(app)/[orgSlug]/admin/settings/payments/payment-providers-settings';
import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { enablePaymentProviders, enableTutoringBooking } from '@iconicedu/web/flags';
import { requireAdminOrgContext } from '@iconicedu/web/lib/admin/require-admin-org-context';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { BillingAudit } from './billing-audit';
import { BillingSettingsEditor } from './billing-settings-editor';

export const metadata: Metadata = {
  title: 'Admin · Payments',
  description: 'How this organization accepts family payments.',
};

export default async function AdminPaymentSettingsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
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

  return (
    <AdminPageShell title="Payments">
      <AdminPageHeading
        title="Payments"
        description="Choose how families pay your organisation. Changes are recorded in the billing audit log."
      />
      <Suspense>
        <PaymentProvidersSettings orgId={org.id} orgSlug={org.slug ?? orgSlug} />
      </Suspense>
      {tutoringBooking ? <BillingSettingsEditor orgId={org.id} /> : null}
      <BillingAudit orgId={org.id} />
    </AdminPageShell>
  );
}
