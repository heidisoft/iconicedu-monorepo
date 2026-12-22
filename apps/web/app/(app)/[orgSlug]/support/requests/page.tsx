import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { DashboardHeader } from '@iconicedu/ui-web';
import {
  getDashboardAccountContext,
  getDashboardProfileContext,
} from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import { FamilyContactsCard } from '@iconicedu/web/components/family/family-contacts-card';
import { loadFamilyContacts } from '@iconicedu/web/lib/api/family-contacts.server';
import { enableSupportQueue } from '@iconicedu/web/flags';
import { MyRequests } from './my-requests';

export const metadata: Metadata = { title: 'My support requests' };

/** The requester's own questions and where each stands (ADR-028 §9). */
export default async function MyRequestsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const { supabase, account } = await getDashboardAccountContext(orgSlug);
  const { profileResponse } = await getDashboardProfileContext(supabase, account.id);
  const profileId = profileResponse.data?.id ?? null;
  const enabled = await enableSupportQueue.run({ identify: { profileId } });
  if (!enabled || !profileId) notFound();
  const contacts = await loadFamilyContacts(
    supabase,
    account.org_id,
    profileResponse.data,
  );
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <DashboardHeader title="My support requests" />
      <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 p-4 sm:p-6 lg:p-8">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">My support requests</h1>
          <p className="max-w-3xl text-sm text-muted-foreground">
            Everything you have asked support, and where each one stands.
          </p>
        </div>
        <FamilyContactsCard
          contacts={contacts}
          orgId={account.org_id}
          orgSlug={orgSlug}
          profileId={profileId}
        />
        <MyRequests orgId={account.org_id} orgSlug={orgSlug} profileId={profileId} />
      </main>
    </div>
  );
}
