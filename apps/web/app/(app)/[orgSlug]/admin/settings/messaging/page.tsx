import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { AiSettingsSection } from '@iconicedu/web/app/(app)/[orgSlug]/admin/settings/messaging/ai-settings-section';
import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { requireAdminOrgContext } from '@iconicedu/web/lib/admin/require-admin-org-context';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import { enableDedicatedStaff } from '@iconicedu/web/flags';
import { MessagingRulesSection } from '@iconicedu/web/components/admin/member-rules';

export const metadata: Metadata = {
  title: 'Admin · Messaging',
  description: 'Messaging settings, including AI-assisted messaging.',
};

export default async function AdminMessagingSettingsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const supabase = await createSupabaseServerClient();
  const org = await buildOrgBySlug(supabase, orgSlug);
  if (!org) notFound();

  const adminContext = await requireAdminOrgContext(org.id);
  if (!adminContext.ok) notFound();

  const showFamilyContact = await enableDedicatedStaff.run({
    identify: { profileId: adminContext.actorProfileId },
  });

  return (
    <AdminPageShell title="Messaging" menu={<AdminAreaMenu area="settings" />}>
      <AdminPageHeading
        title="Messaging"
        description="How messages work in this organization."
      />
      <MessagingRulesSection orgId={org.id} showFamilyContact={showFamilyContact} />
      <AiSettingsSection orgId={org.id} />
    </AdminPageShell>
  );
}
