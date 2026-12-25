import { enableTutorGifts } from '@iconicedu/web/flags';
import {
  getDashboardAccountContext,
  getDashboardProfileContext,
} from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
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
  const { supabase, account } = await getDashboardAccountContext(orgSlug);
  const { profileResponse } = await getDashboardProfileContext(supabase, account.id);
  // ADR-033: gifts owed to tutors go out with their pay, so staff manage them here.
  const giftsEnabled = await enableTutorGifts.run({
    identify: { profileId: profileResponse.data?.id ?? null },
  });
  const can = adminPermissionCheck((await getOrgAccess(account.org_id))?.permissions);
  return renderBillingSectionPage(
    orgSlug,
    'tutor-earnings',
    false,
    giftsEnabled
      ? (orgId) => (
          <GiftsAdminPanel
            orgId={orgId}
            canSettings={can('billing.settings')}
            canClose={can('billing.close')}
          />
        )
      : undefined,
  );
}
