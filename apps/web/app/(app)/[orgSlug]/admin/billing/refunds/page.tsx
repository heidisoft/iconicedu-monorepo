import { renderBillingSectionPage } from '../billing-section-page';

export default async function RefundsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  return renderBillingSectionPage((await params).orgSlug, 'refunds');
}
