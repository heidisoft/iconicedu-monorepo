import { Suspense } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { EarningsFrame } from './earnings-frame';
import { EarningsSkeleton } from './earnings-skeleton';
import { TutorEarningsScreen } from './tutor-earnings-screen';

export const metadata: Metadata = {
  title: 'Earnings',
  description: 'Your estimated pay, what is payable, and cover-ups you owe.',
};

export default async function TutorEarningsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const supabase = await createSupabaseServerClient();
  const org = await buildOrgBySlug(supabase, orgSlug);
  if (!org) notFound();

  return (
    <EarningsFrame>
      <Suspense fallback={<EarningsSkeleton />}>
        <TutorEarningsScreen orgId={org.id} />
      </Suspense>
    </EarningsFrame>
  );
}
