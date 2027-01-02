import type { ReactNode } from 'react';
import { notFound, redirect } from 'next/navigation';

import { requireAdminOrgContext } from '@iconicedu/web/lib/admin/require-admin-org-context';
import { getRequestOrgBySlug } from '@iconicedu/web/lib/org/request-org.server';

export default async function AdminLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const org = await getRequestOrgBySlug(orgSlug);

  if (!org) {
    notFound();
  }

  const adminContext = await requireAdminOrgContext(org.id);

  if (!adminContext.ok) {
    redirect(`/${orgSlug}`);
  }

  return children;
}
