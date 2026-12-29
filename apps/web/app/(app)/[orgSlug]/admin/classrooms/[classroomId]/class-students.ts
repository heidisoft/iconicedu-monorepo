import type { ClassroomBillingVM } from '@iconicedu/shared-types';
import type { ClassStudent } from '@iconicedu/web/app/(app)/[orgSlug]/admin/billing/enrollment-field';

/** The class's students who are in billing, for the staff forms that act on a booking. */
export function classStudents(billing: ClassroomBillingVM): ClassStudent[] {
  return billing.students.flatMap(({ enrollment, learnerName }) =>
    enrollment
      ? [
          {
            enrollmentId: enrollment.id,
            familyId: enrollment.familyId,
            name: learnerName ?? 'Student',
            status: enrollment.status,
            prepaid:
              enrollment.paymentOption === 'lesson_credit' ||
              enrollment.upcomingPaymentOption?.option === 'lesson_credit',
            allowance: enrollment.paymentAllowance,
          },
        ]
      : [],
  );
}
