import { renderBillingSectionPage } from '../billing-section-page';

export default async function GradeChangesPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  return renderBillingSectionPage((await params).orgSlug, 'grade-changes');
}
