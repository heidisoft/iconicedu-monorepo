import { notFound } from 'next/navigation';
import type { AdminChannelListResponse } from '@iconicedu/shared-types';

import {
  CHANNEL_VIEWS,
  channelListDefaults,
  channelListQuery,
  type ChannelViewId,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/channels/channel-views';
import { ChannelsDashboard } from '@iconicedu/web/app/(app)/[orgSlug]/admin/channels/channels-dashboard';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import { AdminPageShell } from '@iconicedu/web/components/admin/admin-page-layout';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { getAdminActions } from '@iconicedu/web/lib/admin/org-access.server';
import { getRequestOrgBySlug } from '@iconicedu/web/lib/org/request-org.server';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';

/**
 * The view's first page, loaded with the page so its rows arrive in the HTML.
 * Null when the API cannot answer: the list then loads it in the browser.
 */
async function loadFirstChannelPage(orgId: string, view: ChannelViewId) {
  try {
    const api = createApiClient(await createSupabaseServerClient());
    const page = await api.get<AdminChannelListResponse>(
      `/admin/channels/${orgId}`,
      Object.fromEntries(
        new URLSearchParams(channelListQuery(channelListDefaults(view))),
      ),
      { cache: 'no-store' },
    );
    return { rows: page.rows, total: page.total, pageCount: page.pageCount };
  } catch {
    return null;
  }
}

export async function renderChannelsViewPage(orgSlug: string, view: ChannelViewId) {
  const org = await getRequestOrgBySlug(orgSlug);
  if (!org) notFound();
  const [actions, initialPage] = await Promise.all([
    getAdminActions(org.id),
    loadFirstChannelPage(org.id, view),
  ]);

  return (
    <AdminPageShell
      title={CHANNEL_VIEWS[view].title}
      menu={<AdminAreaMenu area="channels" activeId={view} />}
    >
      <ChannelsDashboard
        orgSlug={orgSlug}
        orgId={org.id}
        view={view}
        actions={actions.channels}
        initialPage={initialPage}
      />
    </AdminPageShell>
  );
}
