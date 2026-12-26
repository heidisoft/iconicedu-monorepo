import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SUPPORT_QUEUE_VIEW_LABELS, isSupportQueueView } from '@iconicedu/shared-types';

import { AdminPageShell } from '@iconicedu/web/components/admin/admin-page-layout';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import {
  getDashboardAccountContext,
  getDashboardProfileContext,
} from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import { getRequestOrgBySlug } from '@iconicedu/web/lib/org/request-org.server';
import { SupportRequestEditor } from '../support-request-editor';
import { supportQueueHref } from '../support-queue-format';

export const metadata: Metadata = { title: 'Admin · Support request' };

/** One request, opened from the queue like a classroom from its list. */
export default async function SupportRequestPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string; requestId: string }>;
  searchParams: Promise<{ from?: string | string[] }>;
}) {
  const { orgSlug, requestId } = await params;
  const { from } = await searchParams;
  const view = isSupportQueueView(from) ? from : 'unassigned';
  const org = await getRequestOrgBySlug(orgSlug);
  if (!org) notFound();
  const { supabase, account } = await getDashboardAccountContext(orgSlug);
  const { profileResponse } = await getDashboardProfileContext(supabase, account.id);
  return (
    <AdminPageShell
      title="Support request"
      menu={<AdminAreaMenu area="channels" activeId="support" />}
    >
      <SupportRequestEditor
        orgId={org.id}
        orgSlug={orgSlug}
        requestId={requestId}
        meProfileId={profileResponse.data?.id ?? null}
        back={{
          href: supportQueueHref(orgSlug, view),
          label: SUPPORT_QUEUE_VIEW_LABELS[view],
        }}
      />
    </AdminPageShell>
  );
}
