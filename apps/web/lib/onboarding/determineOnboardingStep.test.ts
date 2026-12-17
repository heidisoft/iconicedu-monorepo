import { describe, expect, it } from 'vitest';
import type { UserAccountVM, UserProfileVM } from '@iconicedu/shared-types';

import { determineOnboardingStep } from './determineOnboardingStep';

const account = { contacts: { phoneE164: '+15555550100' } } as UserAccountVM;
const person = (over: Record<string, unknown>) =>
  ({
    kind: 'guardian',
    profile: { firstName: 'Test', lastName: 'Parent' },
    prefs: { timezone: 'America/New_York' },
    children: { items: [{}] },
    ...over,
  }) as unknown as UserProfileVM;

describe('determineOnboardingStep', () => {
  it('lets a parent finish without a city or region', () => {
    expect(determineOnboardingStep(person({}), account)).toBeNull();
  });

  it('still asks a parent for a phone, name, time zone and child', () => {
    expect(determineOnboardingStep(person({}), null)).toBe('account-phone');
    expect(determineOnboardingStep(person({ profile: {} }), account)).toBe('profile');
    expect(determineOnboardingStep(person({ prefs: { timezone: 'UTC' } }), account)).toBe(
      'preferences-timezone',
    );
    expect(determineOnboardingStep(person({ children: { items: [] } }), account)).toBe(
      'family',
    );
  });

  it('still asks tutors for their location', () => {
    expect(determineOnboardingStep(person({ kind: 'educator' }), account)).toBe(
      'location',
    );
  });
});
