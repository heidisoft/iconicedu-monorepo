import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { TeachingScreen } from './teaching-screen';

export const metadata: Metadata = {
  title: 'Teaching',
  description: 'Your weekly availability, away times and rates.',
};

export default async function TeachingPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const [{ orgSlug }, { tab }] = await Promise.all([params, searchParams]);
  const supabase = await createSupabaseServerClient();
  const org = await buildOrgBySlug(supabase, orgSlug);
  if (!org) notFound();

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 p-4 md:p-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Teaching</h1>
        <p className="text-sm text-muted-foreground">
          When families can book you, when you are away, and what you charge.
        </p>
      </div>
      <TeachingScreen orgId={org.id} initialTab={tab} />
    </main>
  );
}
