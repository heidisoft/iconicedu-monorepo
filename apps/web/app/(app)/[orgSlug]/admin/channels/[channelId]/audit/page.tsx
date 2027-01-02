import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { AuditableConversation } from '@iconicedu/shared-types';

import {
  CHANNEL_VIEWS,
  channelEditorListView,
  channelListHref,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/channels/channel-views';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { requireAdminPermission } from '@iconicedu/web/lib/admin/org-access.server';
import { ApiHttpError, createApiClient } from '@iconicedu/web/lib/api/http-client';
import { getRequestOrgBySlug } from '@iconicedu/web/lib/org/request-org.server';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { ConversationAudit } from './conversation-audit';

export const metadata: Metadata = { title: 'Admin · Audit messages' };

/** Whose conversation it is, before anything is read. */
async function loadConversation(orgId: string, channelId: string) {
  try {
    const api = createApiClient(await createSupabaseServerClient());
    return await api.get<AuditableConversation>(
      `/conversation-audit/${encodeURIComponent(orgId)}/${encodeURIComponent(channelId)}`,
      {},
      { cache: 'no-store' },
    );
  } catch (error) {
    if (error instanceof ApiHttpError && error.status < 500) notFound();
    throw error;
  }
}

/** Needs `messages.audit`, besides the Channels area's own `channels.view`. */
export default async function ConversationAuditPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string; channelId: string }>;
  searchParams: Promise<{ from?: string | string[] }>;
}) {
  const { orgSlug, channelId } = await params;
  await requireAdminPermission(orgSlug, 'messages.audit');
  const org = await getRequestOrgBySlug(orgSlug);
  if (!org) notFound();
  const conversation = await loadConversation(org.id, channelId);
  const listView = channelEditorListView((await searchParams).from, conversation.kind);
  return (
    <AdminPageShell
      title="Audit messages"
      menu={<AdminAreaMenu area="channels" activeId={listView} />}
    >
      <AdminPageHeading
        back={{
          href: channelListHref(orgSlug, listView),
          label: CHANNEL_VIEWS[listView].label,
        }}
        title={
          conversation.title ??
          (conversation.participants.map((person) => person.displayName).join(', ') ||
            'Nobody left in it')
        }
        description="Read this conversation when there is a safeguarding reason. It is read only, the people in it are not alerted, and every audit is kept in the admin audit log."
      />
      <ConversationAudit orgId={org.id} conversation={conversation} />
    </AdminPageShell>
  );
}
