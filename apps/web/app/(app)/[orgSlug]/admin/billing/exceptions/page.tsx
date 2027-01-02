import { renderBillingSectionPage } from '../billing-section-page';

export default async function ExceptionsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  return renderBillingSectionPage((await params).orgSlug, 'exceptions');
}
