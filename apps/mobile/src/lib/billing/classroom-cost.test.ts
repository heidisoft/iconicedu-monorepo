import type { FamilyBillingClassroomVM } from '@iconicedu/shared-types';
import { classroomCostLine, classroomForChannel } from './classroom-cost';

const classroom: FamilyBillingClassroomVM = {
  enrollmentId: 'enrollment-1',
  classroomId: 'space-1',
  classroomTitle: 'Maths',
  learnerName: 'Leo',
  currency: 'USD',
  paymentOption: 'lesson_credit',
  status: 'active',
};

it('lists the option, price, credit set aside and open bills', () => {
  expect(
    classroomCostLine({
      ...classroom,
      lessonPriceMinor: 4500,
      reservedCreditMinor: 9000,
      openMinor: 1250,
    }),
  ).toBe('Lesson credit · $45.00 a lesson · $90.00 set aside · $12.50 on open bills');
});

it('leaves out what is unknown or zero', () => {
  expect(
    classroomCostLine({
      ...classroom,
      paymentOption: 'pay_after',
      lessonPriceMinor: null,
      reservedCreditMinor: 0,
      openMinor: 0,
    }),
  ).toBe('Pay after lessons');
});

it('finds the classroom a conversation belongs to', () => {
  const other = { ...classroom, enrollmentId: 'enrollment-2', channelIds: ['c1', 'c2'] };
  expect(classroomForChannel([classroom, other], 'c2')).toBe(other);
  expect(classroomForChannel([classroom, other], 'c3')).toBeNull();
});
