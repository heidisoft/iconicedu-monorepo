import { renderBillingSectionPage } from '../billing-section-page';

export default async function BillingReportsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  return renderBillingSectionPage((await params).orgSlug, 'reports');
}
