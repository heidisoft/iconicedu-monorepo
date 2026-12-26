import type { FamilyBillingClassroomVM } from '@iconicedu/shared-types';
import { formatMinor } from './family-billing.api';

/**
 * What one classroom costs, in the §1.1 wording (TASK-022): its payment option,
 * the price of a lesson, credit set aside for it, and its share of open bills.
 */
export function classroomCostLine(classroom: FamilyBillingClassroomVM) {
  const money = (minor: number) => formatMinor(minor, classroom.currency);
  const parts = [
    classroom.paymentOption === 'lesson_credit' ? 'Lesson credit' : 'Pay after lessons',
  ];
  if (classroom.lessonPriceMinor)
    parts.push(`${money(classroom.lessonPriceMinor)} a lesson`);
  if (classroom.reservedCreditMinor)
    parts.push(`${money(classroom.reservedCreditMinor)} set aside`);
  if (classroom.openMinor) parts.push(`${money(classroom.openMinor)} on open bills`);
  return parts.join(' · ');
}
