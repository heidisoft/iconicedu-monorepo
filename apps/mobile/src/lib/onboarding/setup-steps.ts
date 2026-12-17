export type WizardStepId =
  | 'name'
  | 'phone'
  | 'location'
  | 'student-profile'
  | 'educator-profile'
  | 'educator-availability'
  | 'first-child'
  | 'notifications';

/** The profile setup screens this person goes through, in order. */
export function buildSteps(
  profileKind: string | null,
  primaryRole: string | null,
  consentShown: boolean,
  hasTimezone: boolean,
): WizardStepId[] {
  const steps: WizardStepId[] = ['name', 'phone'];
  const kind = profileKind ?? primaryRole;
  // Time zone is confirmed on the location step rather than a screen of its own.
  // Parents skip it (the phone's zone is saved on load, and booking asks for the
  // address afterwards) unless the phone could not tell its zone.
  if (kind !== 'guardian' || !hasTimezone) steps.push('location');
  if (kind === 'child') steps.push('student-profile');
  else if (kind === 'educator') {
    steps.push('educator-profile');
    steps.push('educator-availability');
  } else if (kind === 'guardian') {
    steps.push('first-child');
  }
  if (!consentShown) steps.push('notifications');
  return steps;
}
