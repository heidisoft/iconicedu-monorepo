import { DashboardHeader } from '@iconicedu/ui-web';

import { AssessmentDetailSkeleton } from '@iconicedu/web/components/assessments/assessment-skeletons';

export default function Loading() {
  return (
    <div className="flex flex-1 flex-col">
      <DashboardHeader title="Assessment" />
      <div className="flex max-w-xl flex-1 flex-col gap-4 p-6">
        <AssessmentDetailSkeleton />
      </div>
    </div>
  );
}
