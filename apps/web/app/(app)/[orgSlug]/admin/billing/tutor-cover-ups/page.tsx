import { renderBillingSectionPage } from '../billing-section-page';

export default async function TutorCoverUpsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  return renderBillingSectionPage((await params).orgSlug, 'tutor-cover-ups');
}
