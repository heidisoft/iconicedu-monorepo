import { renderBillingSectionPage } from '../billing-section-page';

export default async function TutorEarningsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  return renderBillingSectionPage((await params).orgSlug, 'tutor-earnings');
}
