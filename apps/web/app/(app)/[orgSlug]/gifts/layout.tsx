import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';

import { enableTutorGifts } from '@iconicedu/web/flags';
import {
  getDashboardAccountContext,
  getDashboardProfileContext,
} from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';

/** ADR-033: gifts to tutors open only with `enable-tutor-gifts` (default off). */
export default async function Layout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const { supabase, account } = await getDashboardAccountContext(orgSlug);
  const { profileResponse } = await getDashboardProfileContext(supabase, account.id);
  const enabled = await enableTutorGifts.run({
    identify: { profileId: profileResponse.data?.id ?? null },
  });
  if (!enabled) notFound();
  return children;
}
