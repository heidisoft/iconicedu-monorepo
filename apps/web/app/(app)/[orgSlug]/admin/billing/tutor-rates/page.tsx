import { renderBillingSectionPage } from '../billing-section-page';
import { TutorCancellationTermsPanel } from '../tutor-cancellation-terms-panel';
import { TutorPayRequestsPanel } from '../tutor-pay-requests-panel';

export default async function TutorRatesPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  return renderBillingSectionPage(
    (await params).orgSlug,
    'tutor-rates',
    false,
    (orgId) => (
      <>
        <TutorPayRequestsPanel orgId={orgId} />
        <TutorCancellationTermsPanel orgId={orgId} />
      </>
    ),
  );
}
