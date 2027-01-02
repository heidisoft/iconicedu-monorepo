import { renderBillingSectionPage } from '../billing-section-page';

export default async function ClassroomActivationPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  return renderBillingSectionPage((await params).orgSlug, 'activation');
}
