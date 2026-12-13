import { renderBillingSectionPage } from '../billing-section-page';

export default async function TutorRatesPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  return renderBillingSectionPage((await params).orgSlug, 'tutor-rates');
}
