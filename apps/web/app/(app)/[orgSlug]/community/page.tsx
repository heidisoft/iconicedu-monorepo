import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DashboardHeader } from '@iconicedu/ui-web';
import {
  getDashboardAccountContext,
  getDashboardProfileContext,
} from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import { MyCommunity } from './my-community';

export const metadata: Metadata = {
  title: 'Your community',
  description: 'Your waiting posts, pages with your words, and people you blocked.',
};

/**
 * No flag check: someone who agreed to a public page has to be able to change their mind
 * even while the community is switched off. The links to it follow the flag.
 */
export default async function Page({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const { supabase, account } = await getDashboardAccountContext(orgSlug);
  const { profileResponse } = await getDashboardProfileContext(supabase, account.id);
  const profile = profileResponse.data;
  if (!profile || profile.kind === 'child') notFound();
  return (
    <div className="flex min-h-full flex-col">
      <DashboardHeader title="Your community" />
      <main className="mx-auto flex w-full max-w-4xl flex-col p-4 sm:p-6 lg:p-8">
        <h1 className="text-2xl font-semibold tracking-tight">Your community</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          What is waiting for a moderator, what you let us publish, and who you blocked.
        </p>
        <MyCommunity orgId={account.org_id} profileId={profile.id} />
      </main>
    </div>
  );
}
