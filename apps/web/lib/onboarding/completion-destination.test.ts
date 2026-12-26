import { expect, it } from 'vitest';
import { onboardingCompletionNext } from './completion-destination';

it('continues to booking for a guardian who can book', () => {
  expect(onboardingCompletionNext('guardian', true)).toBe('booking');
});

it.each([
  ['guardian', false],
  ['educator', true],
  ['child', true],
] as const)('sends %s home with booking enabled=%s', (kind, enabled) => {
  expect(onboardingCompletionNext(kind, enabled)).toBe('home');
});
