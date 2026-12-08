import { Suspense } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { enableTutoringBooking } from '@iconicedu/web/flags';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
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

  // The API enforces the same flag and that the caller is an active tutor.
  const enabled = await enableTutoringBooking.run({ identify: { orgId: org.id } });
  if (!enabled) notFound();

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-4 md:p-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Earnings</h1>
        <p className="text-sm text-muted-foreground">
          Estimated pay from your rate and lesson minutes. Payable lessons are ready to
          pay; lessons paid on collection wait for the family&apos;s payment.
        </p>
      </div>
      <Suspense>
        <TutorEarningsScreen orgId={org.id} />
      </Suspense>
    </main>
  );
}
