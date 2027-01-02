import { renderBillingSectionPage } from '../billing-section-page';

export default async function PayoutsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  return renderBillingSectionPage((await params).orgSlug, 'payouts');
}
