import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { enablePaymentProviders, enableTutoringBooking } from '@iconicedu/web/flags';
import { requireAdminOrgContext } from '@iconicedu/web/lib/admin/require-admin-org-context';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { BillingOperations } from './billing-operations';

export const metadata: Metadata = {
  title: 'Admin · Billing operations',
  description: 'Review bills, approve refunds and resolve payment exceptions.',
};

export default async function AdminBillingOperationsPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ section?: string | string[] }>;
}) {
  const { orgSlug } = await params;
  const supabase = await createSupabaseServerClient();
  const org = await buildOrgBySlug(supabase, orgSlug);
  if (!org) notFound();

  const adminContext = await requireAdminOrgContext(org.id);
  if (!adminContext.ok) notFound();

  // The API checks billing permission on every call; this only hides the page.
  const enabled =
    (await enablePaymentProviders.run({ identify: { orgId: org.id } })) &&
    (await enableTutoringBooking.run({ identify: { orgId: org.id } }));
  if (!enabled) notFound();

  const { section } = await searchParams;
  return (
    <AdminPageShell title="Billing operations">
      <AdminPageHeading
        title="Billing operations"
        description="Month-end review, bills and top-ups, refunds, payment exceptions, classroom activation and booking for families. Every action is recorded in the billing audit log."
      />
      {/* flag-exempt: Navigation for existing billing operations retains their existing gates. */}
      <BillingOperations
        orgId={org.id}
        basePath={`/${orgSlug}/admin/billing`}
        section={typeof section === 'string' ? section : undefined}
      />
    </AdminPageShell>
  );
}
