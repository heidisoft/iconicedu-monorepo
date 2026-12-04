# Mobile Guided Tours

Guided tours spotlight real controls in the mobile app and explain them in a short card, so new parents, students, tutors and staff learn where things are. Each screen has its own short tour, shown the first time someone lands there: Home, Messages, Notifications, Account, and a classroom. Tours are presentation only: they read no new data and need no API or database changes.

All tour behavior is behind the `enable-mobile-app-tour` PostHog flag (default off, no environment-variable fallback).

## Pieces

| Piece                             | Location                                                                            | Role                                                                                                                                                                  |
| --------------------------------- | ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SpotlightOverlay`                | `packages/ui-native/src/components/SpotlightOverlay.tsx`                            | Full-screen modal that dims everything except one rectangle and shows the explanation card. Framework-neutral; takes window coordinates and colors.                   |
| `TourProvider`, `useTour`         | `apps/mobile/src/components/tour/tour-provider.tsx`                                 | Runs one tour at a time: role check, saved-outcome check, anchor measurement, step navigation, analytics, accessibility fallback. Mounted in `app/(app)/_layout.tsx`. |
| `useTourAnchor`, `TourAnchorView` | `apps/mobile/src/components/tour/`                                                  | Mark an element a step can spotlight (`TourAnchorView` inside render props such as list rows).                                                                        |
| Anchor ids                        | `apps/mobile/src/lib/tour/tour-anchors.ts`                                          | The single list of spotlightable elements; steps and screens both reference it.                                                                                       |
| Tour copy                         | `apps/mobile/src/lib/tour/screen-tours.ts`, `classroom-tours.ts`, `tour-catalog.ts` | One tour per screen per role; `getTour(kind, role)` looks one up.                                                                                                     |
| `useScreenTour`, `useTourReplays` | `apps/mobile/src/components/tour/use-screen-tour.ts`                                | Start a screen's tour the first time it is focused and loaded; list every tour for Account → Help → "Show me around the app".                                         |
| Tour types, role, storage         | `apps/mobile/src/lib/tour/`                                                         | `TourDefinition`/`TourStep`, `resolveTourRole`, device-local outcome storage.                                                                                         |
| Presentation slot                 | `apps/mobile/src/lib/presentation-slot.ts`                                          | Makes sure full-screen prompts never stack.                                                                                                                           |

## Roles

Each profile kind has its own tours: `guardian`, `child`, `educator` and `staff`. Tour ids are `<kind>.<role>` with kinds `home`, `messages`, `notifications`, `account` and `classroom`, for example `home.guardian` or `classroom.educator`. `startTour` refuses a definition whose role does not match the signed-in profile, and no tour runs while a parent uses "View as" their child.

## Adding A Step

1. Tag the element on its screen:

   ```tsx
   const supportAnchor = useTourAnchor(TOUR_ANCHORS.homeSupport);
   return <View {...supportAnchor}>{/* the Support button */}</View>;
   ```

2. Add a step to the tour definition: `{ id: 'support', anchor: TOUR_ANCHORS.homeSupport, title, body }`. Omit `anchor` for a centred card, or pass a list of anchors to use the first one on screen. New anchor ids go in `tour-anchors.ts`.

A step whose anchor is not mounted, laid out and on screen (centre inside the window) within 1.5 seconds is skipped, so steps for role-specific, data-dependent or flag-gated UI need no extra conditions, and copy must make sense when any step is missing. `tour-catalog.test.ts` enforces titles of at most 28 characters, bodies of at most 25 words, and that each tour only uses its own screen's anchors.

An element that may start off screen (a tile in a horizontal row, a row far down a screen) can pass `reveal` to `useTourAnchor`; it runs once, before measuring, when a step targeting that anchor starts. Use a non-animated scroll so the measurement is final.

## Screen Tours

Each tab screen calls `useScreenTour(kind, { ready })`. Once the screen is focused and loaded it waits 800ms for layout to settle and starts the signed-in role's tour for that screen, once ever per profile.

| Tour          | Steps                                                                                                                                                                                                                                                             |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Home          | Overview row (upcoming and completed sessions) → Messages tab → Notifications tab → Account tab → switch to a child's account on this device (parents only) → Support                                                                                             |
| Messages      | All filter (every recent conversation, unread first) → Direct Messages filter (one-to-one with a tutor, parents or anyone, by role) → Classrooms filter → swipe the first conversation (left for hide and more options, right for read or unread) → Mark all read |
| Notifications | All, Classes, Payment and System tabs (each skipped when the feed has no such tab) → the first notification (tap to open the classroom or chat, or read the details) → Mark all read                                                                              |
| Account       | (parents) Switch to child account → Profile and Location → Family → Help, "Show me around the app"; everyone else: Profile and Location → Help                                                                                                                    |

| Anchor                        | Element                                                                              |
| ----------------------------- | ------------------------------------------------------------------------------------ |
| `home.overview`               | The whole overview row; scrolls to the first session tile before the spotlight       |
| `home.tab.messages`           | Messages tab button (bottom bar, or side rail on tablets)                            |
| `home.tab.notifications`      | Notifications tab button                                                             |
| `home.tab.account`            | Account tab button                                                                   |
| `home.family-switch`          | Family switch button (parents and children with linked accounts)                     |
| `home.support`                | Support button (only with a support channel)                                         |
| `messages.all`                | Messages "All" filter                                                                |
| `messages.direct`             | Messages "Direct Messages" filter                                                    |
| `messages.classrooms`         | Messages "Classrooms" filter                                                         |
| `messages.conversation-swipe` | First conversation row in the list (the tour waits for the list to load)             |
| `messages.mark-all-read`      | Messages "Mark all read" button                                                      |
| `inbox.first-item`            | First notification in the list (no step when there are none)                         |
| `inbox.tab.all`               | Notifications "All" tab                                                              |
| `inbox.tab.classes`           | Notifications "Classes" tab                                                          |
| `inbox.tab.payment`           | Notifications "Payment" tab                                                          |
| `inbox.tab.system`            | Notifications "System" tab                                                           |
| `inbox.mark-all-read`         | Notifications "Mark all read" button                                                 |
| `account.family-switch`       | Account "Switch to child account" row (parents with linked children; scrolls to top) |
| `account.profile`             | Account "Personal" card (Profile and Location)                                       |
| `account.family`              | Account Family card (parents only; scrolls into view)                                |
| `account.help`                | Account Help card, "Show me around the app" (scrolls into view)                      |

**Show me around the app:** Account → Help has a single row that opens a sheet listing every guide in plain language, each with a one-line description in the person's own terms (for example "Chatting with your child's tutor and classes" for parents): Your home screen, Messages, Notifications, Your account, and Classrooms when the person has a classroom (`useTourReplays`). The chosen guide starts after the sheet has fully closed (`onDidDismiss`). Tab guides navigate to their tab and replay there; Classrooms opens the first classroom in the person's list with `tour=replay`.

Push permission is not requested by the tours: the Notifications screen already shows its own push nudge, and the presentation slot keeps it from overlapping a tour.

## Classroom Tours

The classroom screen (`app/(app)/spaces/[channelId].tsx`) calls `useScreenTour('classroom', …)`: the first time someone opens any classroom, once it has loaded, the role's classroom tour starts. Opening the screen with `tour=replay` replays it.

- **Steps (parents, students, tutors):** welcome → audience picker → paperclip → the newest message (press and hold to reply, react, copy or save) → Sessions tab → going live → "more" menu (members, files, saved messages) → after-class card. **Staff:** welcome → Sessions → going live → "more" → closing card. Each role has its own wording.
- **Audience picker:** only exists with `enable-channel-communications` on (and never in support channels), so the step is skipped otherwise.
- **Message step:** the classroom screen wraps its message list in `TourMessageTargetProvider` with the newest message's id; whichever row renders it (`MessageItem` or the feed theme's post) registers `classroom.message` through `useTourMessageAnchor`. The newest message sits just above the composer, so it is always on screen. With no messages yet, the step is skipped.
- **More:** the ⋮ button is hidden for read-only staff, so their step is skipped.
- **Going live:** the Join button only exists near class time, so that step lists `classroom.join`, then `classroom.next-class`, then `classroom.tab.sessions`, and spotlights the first one on screen.
- **After class:** the closing cards describe the completion check-in, which the API sends to every participant (tutors, students and staff individually; parents batched).

| Anchor                   | Element                                                                      |
| ------------------------ | ---------------------------------------------------------------------------- |
| `classroom.tab.sessions` | Classroom Sessions tab                                                       |
| `classroom.join`         | Join button in `ClassroomHeroHeader` or `ConversationHeader` (`tourAnchors`) |
| `classroom.next-class`   | Next-class chip in `ClassroomHeroHeader` (`tourAnchors`)                     |
| `classroom.attach`       | Paperclip in `MessageInput` (`tourAnchors`)                                  |
| `classroom.audience`     | Audience picker avatar in `MessageInput` (`tourAnchors`)                     |
| `classroom.message`      | The newest message row (`TourMessageTargetProvider`)                         |
| `classroom.more`         | ⋮ button in `ClassroomHeroHeader` or `ConversationHeader` (`tourAnchors`)    |

### Shared Components

Headers and the message box are used by DMs and channels too. Screens deeper in a stack stay laid out under the top screen, so an anchor registered there could be measured "on screen" while hidden. Shared components therefore register their anchors only when the screen opts in (`tourAnchors` on the headers and `MessageInput`, `TourMessageTargetProvider` for message rows); `useTourAnchor(null)` registers nothing. When the same id is registered more than once, the newest registration (the topmost screen) is tried first.

## Starting And Replaying

- `startTour(definition)` (source `auto`) starts only if the flag is on, the role matches, and this profile has no saved outcome for that tour version.
- `startTour(definition, { source: 'replay' })` ignores the saved outcome, for Account → Help → "Show me around the app".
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
