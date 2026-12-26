import { getDashboardAccountContext } from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import { adminPermissionCheck } from '@iconicedu/web/lib/admin/admin-permissions';
import { getOrgAccess } from '@iconicedu/web/lib/admin/org-access.server';
import { renderBillingSectionPage } from '../billing-section-page';
import { GiftsAdminPanel } from '../gifts-admin-panel';

export default async function TutorEarningsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const { account } = await getDashboardAccountContext(orgSlug);
  // ADR-033: gifts owed to tutors go out with their pay, so staff manage them here.
  const can = adminPermissionCheck((await getOrgAccess(account.org_id))?.permissions);
  return renderBillingSectionPage(orgSlug, 'tutor-earnings', false, (orgId) => (
    <GiftsAdminPanel
      orgId={orgId}
      canSettings={can('billing.settings')}
      canClose={can('billing.close')}
    />
  ));
}
