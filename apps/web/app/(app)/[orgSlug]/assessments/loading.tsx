import { DashboardHeader } from '@iconicedu/ui-web';

import { AssessmentListSkeleton } from '@iconicedu/web/components/assessments/assessment-skeletons';

export default function Loading() {
  return (
    <div className="flex flex-1 flex-col">
      <DashboardHeader title="Assessments" description="Tests assigned to you." />
      <div className="flex flex-1 flex-col gap-4 p-6">
        <AssessmentListSkeleton />
      </div>
    </div>
  );
}
