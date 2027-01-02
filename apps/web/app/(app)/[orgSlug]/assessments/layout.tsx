import type { ReactNode } from 'react';

import { requireOrgAddOn } from '@iconicedu/web/lib/admin/org-access.server';

/** Students' and parents' assessments: only with the Assessments add-on (ADR-040 §8). */
export default async function Layout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ orgSlug: string }>;
}) {
  await requireOrgAddOn((await params).orgSlug, 'assessments');
  return children;
}
