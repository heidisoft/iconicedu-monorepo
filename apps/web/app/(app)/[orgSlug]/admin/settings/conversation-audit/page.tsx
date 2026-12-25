import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import { getRequestOrgBySlug } from '@iconicedu/web/lib/org/request-org.server';
import { ConversationAudit } from './conversation-audit';

export const metadata: Metadata = { title: 'Admin · Audit direct messages' };

export default async function ConversationAuditPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const org = await getRequestOrgBySlug((await params).orgSlug);
  if (!org) notFound();
  return (
    <AdminPageShell
      title="Audit direct messages"
      menu={<AdminAreaMenu area="channels" />}
    >
      <AdminPageHeading
        title="Audit direct messages"
        description="Read a private conversation when there is a safeguarding reason. It is read only, the people in it are not alerted, and every audit is kept in the admin audit log."
      />
      <ConversationAudit orgId={org.id} />
    </AdminPageShell>
  );
}
