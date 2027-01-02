import { expect, it } from 'vitest';
import { lessonProposalToPay } from './lesson-proposals';

const times = [{ priceMinor: 4000 }, { priceMinor: 4000 }, { priceMinor: null }];

it('asks a lesson-credit family for what their credit leaves', () => {
  expect(
    lessonProposalToPay({
      times,
      creditAvailableMinor: 5000,
      paymentOption: 'lesson_credit',
      paysOnAcceptance: false,
    }),
  ).toEqual({ totalMinor: 8000, todayMinor: 3000 });
  expect(
    lessonProposalToPay({
      times,
      creditAvailableMinor: 9000,
      paymentOption: 'lesson_credit',
      paysOnAcceptance: false,
    }).todayMinor,
  ).toBe(0);
});

it('asks a pay-after family nothing unless the academy asks on acceptance (DEC-03)', () => {
  const base = { times, creditAvailableMinor: 0, paymentOption: 'pay_after' as const };
  expect(lessonProposalToPay({ ...base, paysOnAcceptance: false }).todayMinor).toBe(0);
  expect(lessonProposalToPay({ ...base, paysOnAcceptance: true }).todayMinor).toBe(8000);
});

it('never counts negative credit', () => {
  expect(
    lessonProposalToPay({
      times,
      creditAvailableMinor: -500,
      paymentOption: 'lesson_credit',
      paysOnAcceptance: false,
    }).todayMinor,
  ).toBe(8000);
});
