import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { enableTutoringBooking } from '@iconicedu/web/flags';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { TeachingScreen } from './teaching-screen';

export const metadata: Metadata = {
  title: 'Teaching',
  description: 'Your weekly availability, away times and rates.',
};

export default async function TeachingPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const supabase = await createSupabaseServerClient();
  const org = await buildOrgBySlug(supabase, orgSlug);
  if (!org) notFound();

  // The API enforces the same flag and resolves the signed-in tutor on every call.
  const enabled = await enableTutoringBooking.run({ identify: { orgId: org.id } });
  if (!enabled) notFound();

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 p-4 md:p-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Teaching</h1>
        <p className="text-sm text-muted-foreground">
          When families can book you, when you are away, and what you charge.
        </p>
      </div>
      <TeachingScreen orgId={org.id} />
    </main>
  );
}
