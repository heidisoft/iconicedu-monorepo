import { renderBillingSectionPage } from '../billing-section-page';
import { TutorCancellationTermsPanel } from '../tutor-cancellation-terms-panel';

export default async function TutorRatesPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  return renderBillingSectionPage(
    (await params).orgSlug,
    'tutor-rates',
    false,
    (orgId) => <TutorCancellationTermsPanel orgId={orgId} />,
  );
}
