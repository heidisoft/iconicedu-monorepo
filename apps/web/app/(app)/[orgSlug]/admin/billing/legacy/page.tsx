import { renderBillingSectionPage } from '../billing-section-page';

export default async function LegacyPaymentLinksPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  return renderBillingSectionPage((await params).orgSlug, 'legacy');
}
