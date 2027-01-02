import { renderBillingSectionPage } from '../billing-section-page';

export default async function PastDuePage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  return renderBillingSectionPage((await params).orgSlug, 'past-due');
}
