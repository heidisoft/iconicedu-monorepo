import { describe, expect, it } from 'vitest';
import type { UserProfileVM } from '@iconicedu/shared-types';
import { determineOnboardingStep } from './determineOnboardingStep';

const tutor = (change: Record<string, unknown> = {}) =>
  ({
    kind: 'educator',
    profile: { firstName: 'Nimal', lastName: 'Perera' },
    prefs: { timezone: 'Asia/Colombo' },
    location: { city: 'Colombo', region: 'Western' },
    subjects: ['Math'],
    gradesSupported: ['grade_6'],
    availability: null,
    ...change,
  }) as unknown as UserProfileVM;
const account = { contacts: { phoneE164: '+94110000000' } } as never;

describe('a tutor’s pay at sign-up (ADR-043 §2)', () => {
  it('stays on the teaching details until they say what they’d like to be paid', () => {
    expect(determineOnboardingStep(tutor({ payAsked: false }), account)).toBe(
      'educator-profile',
    );
    expect(determineOnboardingStep(tutor({ payAsked: true }), account)).toBe(
      'educator-availability',
    );
  });

  it('never sends back a tutor who finished before it was asked', () => {
    const availability = { availability: { Mon: [9] } };
    expect(
      determineOnboardingStep(tutor({ payAsked: false, availability }), account),
    ).toBeNull();
  });
});
