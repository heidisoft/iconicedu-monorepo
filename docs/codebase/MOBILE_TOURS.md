# Mobile Guided Tours

Guided tours spotlight real controls in the mobile app and explain them in a short card, so new parents, students, tutors and staff learn where things are. Tours are presentation only: they read no new data and need no API or database changes.

All tour behavior is behind the `enable-mobile-app-tour` PostHog flag (default off, no environment-variable fallback).

## Pieces

| Piece                     | Location                                                 | Role                                                                                                                                                                  |
| ------------------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SpotlightOverlay`        | `packages/ui-native/src/components/SpotlightOverlay.tsx` | Full-screen modal that dims everything except one rectangle and shows the explanation card. Framework-neutral; takes window coordinates and colors.                   |
| `TourProvider`, `useTour` | `apps/mobile/src/components/tour/tour-provider.tsx`      | Runs one tour at a time: role check, saved-outcome check, anchor measurement, step navigation, analytics, accessibility fallback. Mounted in `app/(app)/_layout.tsx`. |
| `useTourAnchor`           | `apps/mobile/src/components/tour/use-tour-anchor.ts`     | Marks an element a step can spotlight.                                                                                                                                |
| Tour types, role, storage | `apps/mobile/src/lib/tour/`                              | `TourDefinition`/`TourStep`, `resolveTourRole`, device-local outcome storage.                                                                                         |
| Presentation slot         | `apps/mobile/src/lib/presentation-slot.ts`               | Makes sure full-screen prompts never stack.                                                                                                                           |

## Roles

Each profile kind has its own tours: `guardian`, `child`, `educator` and `staff`. Tour ids are `<kind>.<role>`, for example `welcome.guardian` or `classroom.educator`. `startTour` refuses a definition whose role does not match the signed-in profile, and no tour runs while a parent uses "View as" their child.

## Adding A Step

1. Tag the element on its screen:

   ```tsx
   const supportAnchor = useTourAnchor('home.support');
   return <View {...supportAnchor}>{/* the Support button */}</View>;
   ```

2. Add a step to the tour definition: `{ id: 'support', anchor: 'home.support', title, body }`. Omit `anchor` for a centred card.

A step whose anchor is not mounted and laid out within 1.5 seconds is skipped, so steps for role-specific, data-dependent or flag-gated UI need no extra conditions. Keep titles to a few words and bodies under about 25 words.

## Starting And Replaying

- `startTour(definition)` (source `auto`) starts only if the flag is on, the role matches, and this profile has no saved outcome for that tour version.
- `startTour(definition, { source: 'replay' })` ignores the saved outcome, for "Take the tour again" entries.
- Bump a definition's `version` when its content changes enough that people who saw it should see it again.

## Storage

Outcomes (`completed` or `skipped`) are stored in AsyncStorage under `tour:<tourId>:v<version>:<orgId>:<profileId>`. They are device-local by design: a reinstall or new device shows the tour again. If storage cannot be read, the tour is not shown rather than risk repeating it.

## Prompt Priority

Full-screen prompts claim a shared slot through `usePresentationSlot`. The highest priority claim shows; others wait:

| Prompt              | Priority |
| ------------------- | -------- |
| Required app update | 100      |
| Guided tour         | 50       |
| Push permission     | 40       |
| What's new          | 30       |

## Accessibility

When a screen reader or reduce-motion is on, the tour is shown as a bottom sheet listing every step in order, with a single "Got it" button, instead of the spotlight. Cards use 44pt touch targets and a header role for the title.

## Analytics

`tour started`, `tour step viewed`, `tour completed` and `tour skipped`, each with `tour_id`, `tour_version`, `step_id`, `step_index`, `step_count`, `source` (`auto`/`replay`) and `mode` (`spotlight`/`list`).
