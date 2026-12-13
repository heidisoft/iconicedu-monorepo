import { Suspense } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { enableTutoringBooking } from '@iconicedu/web/flags';
import { DashboardHeader } from '@iconicedu/ui-web';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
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

  // The API enforces the same flag and each family's billing permission on every call.
  const enabled = await enableTutoringBooking.run({ identify: { orgId: org.id } });
  if (!enabled) notFound();

  return (
    <div className="flex flex-1 flex-col">
      <DashboardHeader title="Billing" />
      <main className="flex flex-1 flex-col gap-6 p-4 lg:p-6">
        <Suspense>
          <FamilyBillingScreen orgId={org.id} orgSlug={org.slug ?? orgSlug} />
        </Suspense>
      </main>
    </div>
  );
}
