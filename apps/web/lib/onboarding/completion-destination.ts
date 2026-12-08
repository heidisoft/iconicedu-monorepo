export function onboardingCompletionDestination(
  dashboardPath: string,
  profileKind: string,
  bookingEnabled: boolean,
) {
  return bookingEnabled && profileKind === 'guardian'
    ? { href: `${dashboardPath}/book?from=signup`, closeSettings: true }
    : { href: dashboardPath, closeSettings: false };
}
