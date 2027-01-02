import { renderBillingSectionPage } from '../billing-section-page';

export default async function PaymentsReceivedPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  return renderBillingSectionPage((await params).orgSlug, 'payments');
}
