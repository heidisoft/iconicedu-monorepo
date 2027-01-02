/** What follows the last sign-up step: booking, in a dialog, or the person's home. */
export function onboardingCompletionNext(profileKind: string, bookingEnabled: boolean) {
  return bookingEnabled && profileKind === 'guardian' ? 'booking' : 'home';
}
