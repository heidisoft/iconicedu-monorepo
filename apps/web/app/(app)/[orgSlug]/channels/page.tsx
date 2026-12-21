import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DashboardHeader } from '@iconicedu/ui-web';
import {
  getDashboardAccountContext,
  getDashboardProfileContext,
} from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import {
  joinChannelAction,
  leaveChannelAction,
} from '@iconicedu/web/app/actions/messages';
import { enableChannelDirectory } from '@iconicedu/web/flags';
import { getChannelDirectory } from '@iconicedu/web/lib/channels/channel-directory';
import { ChannelDirectory } from './channel-directory';

export const metadata: Metadata = {
  title: 'Browse channels',
  description: 'Find channels you can join.',
};

export default async function Page({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const { supabase, account } = await getDashboardAccountContext(orgSlug);
  const { profileResponse } = await getDashboardProfileContext(supabase, account.id);
  const profileId = profileResponse.data?.id ?? null;
  if (!profileId || !(await enableChannelDirectory.run({ identify: { profileId } }))) {
    notFound();
  }
  const entries = await getChannelDirectory(supabase, {
    orgId: account.org_id,
    profileId,
  });
  return (
    <div className="flex min-h-full flex-col">
      <DashboardHeader />
      <main className="mx-auto w-full max-w-3xl px-4 py-6">
        <h1 className="text-2xl font-semibold">Browse channels</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Channels open to you. Join to read and take part; leave whenever you like.
        </p>
        <ChannelDirectory
          orgSlug={orgSlug}
          orgId={account.org_id}
          entries={entries}
          joinChannel={joinChannelAction}
          leaveChannel={leaveChannelAction}
        />
      </main>
    </div>
  );
}
