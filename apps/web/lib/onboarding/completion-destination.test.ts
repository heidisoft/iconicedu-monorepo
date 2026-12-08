import { describe, expect, it } from 'vitest';
import { onboardingCompletionDestination } from './completion-destination';

describe('signup completion', () => {
  it('starts booking for a guardian in an enabled organization', () => {
    expect(onboardingCompletionDestination('/academy', 'guardian', true)).toEqual({
      href: '/academy/book?from=signup',
      closeSettings: true,
    });
  });

  it.each([
    ['guardian', false],
    ['educator', true],
    ['child', true],
  ] as const)(
    'returns %s to the organization home with booking enabled=%s',
    (kind, enabled) => {
      expect(onboardingCompletionDestination('/academy', kind, enabled)).toEqual({
        href: '/academy',
        closeSettings: false,
      });
    },
  );
});
