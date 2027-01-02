import { Suspense } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { hasAddOn } from '@iconicedu/shared-types';

import { getOrgAccess } from '@iconicedu/web/lib/admin/org-access.server';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { GiftsFrame, GiftsSkeleton } from './gifts-frame';
import { GiftsScreen } from './gifts-screen';

export const metadata: Metadata = {
  title: 'Gifts',
  description: 'Send a card and a gift to a tutor, and read their thank-you notes.',
};

export default async function GiftsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const supabase = await createSupabaseServerClient();
  const org = await buildOrgBySlug(supabase, orgSlug);
  if (!org) notFound();
  // ADR-040 §8: gifts are an add-on; with it off the page doesn't exist.
  if (!hasAddOn(await getOrgAccess(org.id), 'tutor_gifts')) notFound();

  return (
    <GiftsFrame>
      <Suspense fallback={<GiftsSkeleton />}>
        <GiftsScreen orgId={org.id} orgSlug={orgSlug} />
      </Suspense>
    </GiftsFrame>
  );
}
