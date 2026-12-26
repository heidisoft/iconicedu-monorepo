import { renderBillingSectionPage } from '../billing-section-page';

export default async function LessonProposalsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  return renderBillingSectionPage((await params).orgSlug, 'proposals');
}
