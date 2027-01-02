import { renderBillingSectionPage } from '../billing-section-page';

export default async function BillingFamiliesPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  return renderBillingSectionPage((await params).orgSlug, 'families');
}
