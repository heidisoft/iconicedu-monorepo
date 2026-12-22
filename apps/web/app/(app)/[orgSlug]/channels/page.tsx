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
import { enableChannelDirectory, enableCommunityChannels } from '@iconicedu/web/flags';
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
  const showCommunity =
    profileResponse.data?.kind !== 'child' &&
    (await enableCommunityChannels.run({ identify: { profileId } }));
  const entries = await getChannelDirectory(supabase, {
    orgId: account.org_id,
    profileId,
  });
  return (
    <div className="flex min-h-full flex-col">
      <DashboardHeader title="Browse channels" />
      <main className="mx-auto flex w-full max-w-4xl flex-col p-4 sm:p-6 lg:p-8">
        <h1 className="text-2xl font-semibold tracking-tight">Browse channels</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Channels open to you. Join to read and take part; leave whenever you like.
        </p>
        {showCommunity ? (
          <p className="mt-1 text-sm">
            <a
              href={`/${orgSlug}/community`}
              className="font-medium text-action underline-offset-4 hover:underline"
            >
              Your community
            </a>{' '}
            <span className="text-muted-foreground">
              has your waiting posts, pages with your words, and people you blocked.
            </span>
          </p>
        ) : null}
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
