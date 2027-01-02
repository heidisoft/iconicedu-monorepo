import { DashboardHeader } from '@iconicedu/ui-web';

import { AssessmentResultsSkeleton } from '@iconicedu/web/components/assessments/assessment-skeletons';

export default function Loading() {
  return (
    <div className="flex flex-1 flex-col">
      <DashboardHeader title="Your Results" />
      <div className="flex flex-1 flex-col p-6">
        <AssessmentResultsSkeleton />
      </div>
    </div>
  );
}
