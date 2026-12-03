# Mobile Guided Tours

Guided tours spotlight real controls in the mobile app and explain them in a short card, so new parents, students, tutors and staff learn where things are. Tours are presentation only: they read no new data and need no API or database changes.

All tour behavior is behind the `enable-mobile-app-tour` PostHog flag (default off, no environment-variable fallback).

## Pieces

| Piece                             | Location                                                 | Role                                                                                                                                                                  |
| --------------------------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SpotlightOverlay`                | `packages/ui-native/src/components/SpotlightOverlay.tsx` | Full-screen modal that dims everything except one rectangle and shows the explanation card. Framework-neutral; takes window coordinates and colors.                   |
| `TourProvider`, `useTour`         | `apps/mobile/src/components/tour/tour-provider.tsx`      | Runs one tour at a time: role check, saved-outcome check, anchor measurement, step navigation, analytics, accessibility fallback. Mounted in `app/(app)/_layout.tsx`. |
| `useTourAnchor`, `TourAnchorView` | `apps/mobile/src/components/tour/`                       | Mark an element a step can spotlight (`TourAnchorView` for render props such as tab bar icons).                                                                       |
| Anchor ids                        | `apps/mobile/src/lib/tour/tour-anchors.ts`               | The single list of spotlightable elements; steps and screens both reference it.                                                                                       |
| Welcome tours                     | `apps/mobile/src/lib/tour/welcome-tours.ts`              | One tour per role, with its copy. Started by `useWelcomeTour` on Home, replayed from Account → Help.                                                                  |
| Classroom tours                   | `apps/mobile/src/lib/tour/classroom-tours.ts`            | One tour per role, started the first time someone opens a classroom (`useClassroomTour`), invited from Home (`ClassroomTourCard`), replayed from Account → Help.      |
| Tour types, role, storage         | `apps/mobile/src/lib/tour/`                              | `TourDefinition`/`TourStep`, `resolveTourRole`, device-local outcome storage.                                                                                         |
| Presentation slot                 | `apps/mobile/src/lib/presentation-slot.ts`               | Makes sure full-screen prompts never stack.                                                                                                                           |

## Roles

Each profile kind has its own tours: `guardian`, `child`, `educator` and `staff`. Tour ids are `<kind>.<role>`, for example `welcome.guardian` or `classroom.educator`. `startTour` refuses a definition whose role does not match the signed-in profile, and no tour runs while a parent uses "View as" their child.

## Adding A Step

1. Tag the element on its screen:

   ```tsx
   const supportAnchor = useTourAnchor(TOUR_ANCHORS.homeSupport);
   return <View {...supportAnchor}>{/* the Support button */}</View>;
   ```

2. Add a step to the tour definition: `{ id: 'support', anchor: TOUR_ANCHORS.homeSupport, title, body }`. Omit `anchor` for a centred card, or pass a list of anchors to use the first one on screen. New anchor ids go in `tour-anchors.ts`.

A step whose anchor is not mounted, laid out and on screen (centre inside the window) within 1.5 seconds is skipped, so steps for role-specific, data-dependent or flag-gated UI need no extra conditions, and copy must make sense when any step is missing. `welcome-tours.test.ts` and `classroom-tours.test.ts` enforce titles of at most 28 characters and bodies of at most 25 words.

## Welcome Tours

`useWelcomeTour` runs on Home: once Home is focused and its header and overview have loaded, it waits 800ms for layout to settle and starts the signed-in role's tour. When a tour is completed (not skipped) it calls `requestPushConsent()`, which shows the push permission sheet only if that is still needed.

| Anchor          | Element                                                  |
| --------------- | -------------------------------------------------------- |
| `home.overview` | Home "Overview" section (metric tiles)                   |
| `home.support`  | Home Support button (only with a support channel)        |
| `home.profile`  | Home avatar, which opens Account                         |
| `tabs.messages` | Messages tab icon (bottom bar and tablet side rail)      |
| `tabs.inbox`    | Notifications tab icon (bottom bar and tablet side rail) |

Account → Help → "Take the app tour" (shown only when a tour applies) navigates to Home and replays the role's welcome tour.

## Classroom Tours

`useClassroomTour` runs on the classroom screen (`app/(app)/spaces/[channelId].tsx`): once the classroom has loaded it starts the role's classroom tour, once ever per profile. Opening the screen with `tour=replay` replays it.

- **Home invitation:** while a parent, student or tutor has a booked session and has not finished or dismissed the classroom tour, Home shows "Get to know your classroom" for that session's classroom. "Show me" opens the classroom (where the tour starts); "Not now" records the tour as skipped (`dismissTour`, analytics `source: 'invite'`).
- **Replay:** Account → Help → "How classrooms work" opens the first classroom in the person's list with `tour=replay`. It is hidden when the person has no classroom.
- **Going live:** the Join button only exists near class time, so that step lists `classroom.join`, then `classroom.next-class`, then `classroom.tab.sessions`, and spotlights the first one on screen.
- **After class:** the closing cards describe the completion check-in, which the API sends to every participant (tutors, students and staff individually; parents batched).

| Anchor                   | Element                                                                      |
| ------------------------ | ---------------------------------------------------------------------------- |
| `classroom.tab.messages` | Classroom Messages tab                                                       |
| `classroom.tab.sessions` | Classroom Sessions tab                                                       |
| `classroom.join`         | Join button in `ClassroomHeroHeader` or `ConversationHeader` (`tourAnchors`) |
| `classroom.next-class`   | Next-class chip in `ClassroomHeroHeader` (`tourAnchors`)                     |
| `classroom.attach`       | Paperclip in `MessageInput` (`attachTourAnchor`)                             |

### Shared Components

Headers and the message box are used by DMs and channels too. Screens deeper in a stack stay laid out under the top screen, so an anchor registered there could be measured "on screen" while hidden. Shared components therefore register their anchors only when the screen opts in (`tourAnchors`, `attachTourAnchor`); `useTourAnchor(null)` registers nothing. When the same id is registered more than once, the newest registration (the topmost screen) is tried first.

## Starting And Replaying

- `startTour(definition)` (source `auto`) starts only if the flag is on, the role matches, and this profile has no saved outcome for that tour version.
- `startTour(definition, { source: 'replay' })` ignores the saved outcome, for "Take the tour again" entries.
- Bump a definition's `version` when its content changes enough that people who saw it should see it again.

## Storage

Outcomes (`completed` or `skipped`) are stored in AsyncStorage under `tour:<tourId>:v<version>:<orgId>:<profileId>`. They are device-local by design: a reinstall or new device shows the tour again. If storage cannot be read, the tour is not shown rather than risk repeating it.

## Prompt Priority

Full-screen prompts claim a shared slot through `usePresentationSlot`. The prompt on screen keeps the slot until it closes; nothing is pulled away mid-read. When it closes, the highest priority waiting prompt shows next (equal priorities first come, first served). Each prompt component claims the slot itself, so callers keep passing `visible` as before.

| Prompt                                       | Priority |
| -------------------------------------------- | -------- |
| Required app update (`UpdateRequiredBanner`) | 100      |
| Guided tour (`TourProvider`)                 | 50       |
| Push permission (`PushPermissionSheet`)      | 40       |
| Push nudge (`PushNudgeSheet`)                | 40       |
| What's new (`WhatsNewModal`)                 | 30       |

Any new full-screen prompt should claim the slot the same way.

## Accessibility

When a screen reader or reduce-motion is on, the tour is shown as a bottom sheet listing every step in order, with a single "Got it" button, instead of the spotlight. Cards use 44pt touch targets and a header role for the title.

## Analytics

`tour started`, `tour step viewed`, `tour completed` and `tour skipped`, each with `tour_id`, `tour_version`, `step_id`, `step_index`, `step_count`, `source` (`auto`/`replay`) and `mode` (`spotlight`/`list`).
