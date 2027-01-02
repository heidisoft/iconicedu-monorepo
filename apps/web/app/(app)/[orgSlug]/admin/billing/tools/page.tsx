import { renderBillingSectionPage } from '../billing-section-page';

export default async function ClassroomToolsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  return renderBillingSectionPage((await params).orgSlug, 'tools');
}
