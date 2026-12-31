import { Suspense } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { DashboardHeader } from '@iconicedu/ui-web';
import {
  getDashboardAccountContext,
  getDashboardProfileContext,
} from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import { ExperimentalBillingNotice } from '@iconicedu/web/components/payments/experimental-billing-notice';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { FamilyBillingSkeleton } from './billing-skeleton';
import { FamilyBillingScreen } from './family-billing-screen';

export const metadata: Metadata = {
  title: 'Billing',
  description: 'What is due, credit, payments and your saved card.',
};

export default async function FamilyBillingPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const supabase = await createSupabaseServerClient();
  const org = await buildOrgBySlug(supabase, orgSlug);
  if (!org) notFound();
  // Lesson times as the calendar shows them: in the viewer's profile timezone.
  const { account } = await getDashboardAccountContext(orgSlug);
  const { currentUserProfile } = await getDashboardProfileContext(supabase, account.id);

  return (
    <div className="flex flex-1 flex-col">
      <DashboardHeader title="Billing" />
      <main className="flex flex-1 flex-col gap-6 p-4 lg:p-6">
        <ExperimentalBillingNotice audience="family" />
        <Suspense fallback={<FamilyBillingSkeleton />}>
          <FamilyBillingScreen
            orgId={org.id}
            orgSlug={org.slug ?? orgSlug}
            timezone={currentUserProfile?.prefs.timezone ?? null}
          />
        </Suspense>
      </main>
    </div>
  );
}
