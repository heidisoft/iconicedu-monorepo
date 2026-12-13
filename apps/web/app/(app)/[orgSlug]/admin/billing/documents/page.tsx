import { renderBillingSectionPage } from '../billing-section-page';

export default async function BillingDocumentsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  return renderBillingSectionPage((await params).orgSlug, 'documents');
}
