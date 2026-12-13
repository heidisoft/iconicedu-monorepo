import { enableTutorCancellationTerms } from '@iconicedu/web/flags';
import { renderBillingSectionPage } from '../billing-section-page';
import { TutorCancellationTermsPanel } from '../tutor-cancellation-terms-panel';

export default async function TutorRatesPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const showCancellationTerms = await enableTutorCancellationTerms();
  return renderBillingSectionPage(
    (await params).orgSlug,
    'tutor-rates',
    false,
    showCancellationTerms
      ? (orgId) => <TutorCancellationTermsPanel orgId={orgId} />
      : undefined,
  );
}
