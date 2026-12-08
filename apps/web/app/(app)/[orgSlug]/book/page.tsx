import { Suspense } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { enableTutoringBooking } from '@iconicedu/web/flags';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { BookingFlow } from './booking-flow';

export const metadata: Metadata = {
  title: 'Book a class',
  description: 'Find a weekly time with a tutor and book it.',
};

export default async function BookClassPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const supabase = await createSupabaseServerClient();
  const org = await buildOrgBySlug(supabase, orgSlug);
  if (!org) notFound();

  // The API enforces the same flag and the guardian's billing permission on every call.
  const enabled = await enableTutoringBooking.run({ identify: { orgId: org.id } });
  if (!enabled) notFound();

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-4 md:p-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Book a class</h1>
        <p className="text-sm text-muted-foreground">
          Pick a weekly time that works for your family.
        </p>
      </div>
      <Suspense>
        <BookingFlow orgId={org.id} orgSlug={org.slug ?? orgSlug} />
      </Suspense>
    </main>
  );
}
