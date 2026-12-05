import * as SplashScreen from 'expo-splash-screen';

let hidden = false;

/**
 * Keeps the native splash screen up past the first JS frame, so a cold start
 * goes straight from the splash to the first real screen instead of flashing
 * through a blank frame and a loading spinner. Call once at module scope in
 * the root layout.
 */
export function holdSplashScreen(): void {
  void SplashScreen.preventAutoHideAsync().catch(() => {});
}

/** Hides the native splash screen. Safe to call more than once. */
export function hideSplashScreen(): void {
  if (hidden) return;
  hidden = true;
  void SplashScreen.hideAsync().catch(() => {});
}
