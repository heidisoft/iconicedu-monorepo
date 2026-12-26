import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { TeachingFrame } from './teaching-frame';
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
    <TeachingFrame>
      <TeachingScreen orgId={org.id} initialTab={tab} />
    </TeachingFrame>
  );
}
