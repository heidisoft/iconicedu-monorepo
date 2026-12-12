import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import { SignupRulesSection } from '@iconicedu/web/components/admin/member-rules';
import { enableMemberPolicies } from '@iconicedu/web/flags';
import { requireAdminOrgContext } from '@iconicedu/web/lib/admin/require-admin-org-context';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';

export const metadata: Metadata = {
  title: 'Admin · Sign-up & joining',
  description: 'Who can sign up to the organization, and in which roles.',
};

export default async function AdminSignupSettingsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const supabase = await createSupabaseServerClient();
  const org = await buildOrgBySlug(supabase, orgSlug);
  if (!org) notFound();
  if (!(await enableMemberPolicies.run({ identify: { orgId: org.id } }))) notFound();

  const adminContext = await requireAdminOrgContext(org.id);
  if (!adminContext.ok) notFound();

  return (
    <AdminPageShell title="Sign-up & joining" menu={<AdminAreaMenu area="settings" />}>
      <AdminPageHeading
        title="Sign-up & joining"
        description="Who can join this organization on their own, and who needs an invitation."
      />
      <SignupRulesSection orgId={org.id} />
    </AdminPageShell>
  );
}
