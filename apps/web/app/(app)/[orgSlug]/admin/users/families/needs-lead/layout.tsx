import type { ReactNode } from 'react';

import { requireOrgAddOn } from '@iconicedu/web/lib/admin/org-access.server';

/** Leads and teams: only with the Dedicated staff & teams add-on (ADR-040 §8). */
export default async function Layout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ orgSlug: string }>;
}) {
  await requireOrgAddOn((await params).orgSlug, 'dedicated_staff');
  return children;
}
