import { renderBillingSectionPage } from '../billing-section-page';

export default async function FamilyBookingPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  return renderBillingSectionPage((await params).orgSlug, 'booking');
}
