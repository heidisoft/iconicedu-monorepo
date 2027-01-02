import type { ClassroomBillingVM } from '@iconicedu/shared-types';
import type { ClassStudent } from '@iconicedu/web/app/(app)/[orgSlug]/admin/billing/enrollment-field';

/** The class's students who are in billing, for the staff forms that act on a booking. */
export function classStudents(billing: ClassroomBillingVM): ClassStudent[] {
  return billing.students.flatMap(({ enrollment, learnerName }) =>
    enrollment
      ? [
          {
            enrollmentId: enrollment.id,
            name: learnerName ?? 'Student',
            status: enrollment.status,
          },
        ]
      : [],
  );
}
