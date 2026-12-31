import type { ReactNode } from 'react';
import { notFound, permanentRedirect } from 'next/navigation';
import { openingPermissions } from '@iconicedu/shared-types';

import { BillingOperations } from './billing-operations';
import {
  billingSectionHeading,
  billingSectionHref,
  resolveBillingSection,
  type BillingOperationSection,
} from './billing-sections';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { ExperimentalBillingNotice } from '@iconicedu/web/components/payments/experimental-billing-notice';
import {
  adminActionPermissions,
  adminPermissionCheck,
} from '@iconicedu/web/lib/admin/admin-permissions';
import { getOrgAccess } from '@iconicedu/web/lib/admin/org-access.server';
import { requireAdminOrgContext } from '@iconicedu/web/lib/admin/require-admin-org-context';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';

export async function renderBillingSectionPage(
  orgSlug: string,
  requested: BillingOperationSection,
  redirectLegacyUrl = false,
  /** More for this section, below its panel. */
  extra?: (orgId: string) => ReactNode,
) {
  const supabase = await createSupabaseServerClient();
  const org = await buildOrgBySlug(supabase, orgSlug);
  if (!org) notFound();

  const adminContext = await requireAdminOrgContext(org.id);
  if (!adminContext.ok) notFound();

  const access = await getOrgAccess(org.id);
  // Organization-wide sections need the role; Families and Refunds open from a team too,
  // and show only its families (ADR-037).
  const can = adminPermissionCheck(access?.permissions);
  const teamCan = adminPermissionCheck(access ? openingPermissions(access) : undefined);
  const active = resolveBillingSection(requested, can, teamCan);
  if (active !== requested || redirectLegacyUrl) {
    permanentRedirect(billingSectionHref(orgSlug, active));
  }

  return (
    <AdminPageShell
      title="Billing"
      menu={<AdminAreaMenu area="billing" activeId={active} />}
    >
      <AdminPageHeading {...billingSectionHeading(active)} />
      <ExperimentalBillingNotice audience="staff" />
      {/* flag-exempt: Navigation for existing billing operations retains their existing gates. */}
      <BillingOperations
        orgId={org.id}
        section={active}
        actions={adminActionPermissions(teamCan).billing}
      />
      {extra?.(org.id)}
    </AdminPageShell>
  );
}
