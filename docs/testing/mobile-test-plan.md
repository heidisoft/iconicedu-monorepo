# Mobile App — Manual QA Test Plan

> Last updated: 2026-05-05  
> Covers: Expo 55 / SDK 55, React Native 0.83.2, Expo Router v7

Check off each item as it is verified. Mark with **FAIL** and a note if something is broken.

---

## 1. Authentication

Automated local iOS coverage: `pnpm --filter mobile test:e2e:auth`. Prerequisites and safety boundaries are documented in [Testing](../codebase/TESTING.md#mobile-auth-e2e-real-local-services). This uses real local Supabase OTP emails, API requests, persisted sessions, and database assertions; the manual checks below still cover OAuth and platform permission variations.

### 1.1 OTP Login

- [ ] Email input accepts a valid email address
- [ ] Empty / invalid email shows inline validation error
- [ ] "Send code" button sends OTP email and transitions to OTP screen
- [ ] 6-digit code auto-verifies on last digit entry
- [ ] Manual "Verify" button also works after entering 6 digits
- [ ] Invalid code shows error message
- [ ] "Resend code" link sends a new OTP
- [ ] Session expiry message is shown after returning to login with an expired session
- [ ] Successful OTP routes to Profile Setup if onboarding is incomplete
- [ ] Successful OTP routes directly to Home if onboarding is already complete
- [ ] Complete guardian profile setup and add a learner. An organization with bookable subjects and tutoring booking enabled opens **Book a class**. Choose a subject, hold a time, accept the pay-after terms or complete a test-mode checkout, and open the classroom once it is ready.
- [ ] **Skip for now** on that booking screen opens Home. With the flag off or no eligible offerings, completed signup goes straight to Home.
- [ ] Profile Setup shows editable Display Name alongside First Name and Last Name; Jane Smith defaults to Jane S, name edits update the suggestion, and a custom display name is preserved and saved. Blank display names cannot continue.

### 1.2 Google OAuth

- [ ] "Continue with Google" button opens the OAuth flow
- [ ] Successful Google auth routes to app / profile setup
- [ ] Cancelled Google auth returns to login screen cleanly

### 1.3 Profile Setup (New Users)

- [ ] Name step saves first/last name and advances
- [ ] Phone country defaults to United States (+1), regardless of device region. The selector shows the country name and calling code above the number. It opens a sheet with alphabetical rows, search by country or calling code (including +), a selected checkmark, a no-results message, and Close. Selecting a country preserves the typed number; dismissing preserves the selection. Verify keyboard scrolling and light/dark appearance.
- [ ] Phone number step is optional for children and advances
- [ ] Denying location opens a searchable time-zone sheet with alphabetical city names (for example New York), region and current UTC offset, selected checkmark, Close, and a no-results message. Search supports city names and time-zone IDs. Selection closes the sheet and persists the original IANA time-zone ID. Manual selection is also available without requesting location. GPS prefills all returned address fields; selecting a time-zone city suggests only its unambiguous country. Suggestions stay editable, preserve manual edits, and never guess a city, postal code or state.
- [ ] Your location country picker matches the time-zone sheet: alphabetical searchable country names, selected checkmark, no-results message, and Close. Selecting a country updates the address labels and preserves typed city, state/region, and postal code; dismissing preserves the country.
- [ ] Country-specific location fields follow the country address metadata: US city/state/ZIP are required (5 digits or ZIP+4, leading zeroes preserved); Canada requires province/postal code; UK requires postcode without county; Singapore requires its 6-digit postal code without city/region; UAE requires emirate without postal code; Sri Lankan postal code is optional. Invalid postal codes return a field-specific API error. Switching countries updates labels, visibility, and required status.
- [ ] Student and first-child grade selectors use the shared searchable sheet, with country-specific labels, education ordering (Grade 2 before Grade 10), selected checkmark, no-results message, and Close. Selecting saves the grade ID; dismissal preserves it.
- [ ] Educator-specific availability step appears for educator role
- [ ] Back navigation between steps works
- [ ] Completing all steps routes to Home

### 1.4 Session Persistence

- [ ] Closing and reopening the app keeps the user logged in
- [ ] Token refresh happens silently in the background
- [ ] Sign-out clears credentials and returns to Login screen

---

## 2. Bottom Tab Navigation

- [ ] Home tab loads without errors
- [ ] Messages tab shows channel list
- [ ] Notifications (Inbox) tab shows activity feed
- [ ] Account tab shows profile and settings
- [ ] Account tab opens Support requests, and Browse channels when Community channels is on; neither is in Messages
- [ ] Unread badge appears on Messages tab when there are unread channels
- [ ] Unread badge appears on Notifications tab when there are unread activities
- [ ] Badges clear after viewing the relevant screen / marking as read

---

## 3. Home Screen

- [ ] Upcoming sessions are listed in chronological order
- [ ] Ongoing sessions are visually distinguished
- [ ] Past sessions are shown separately (or collapsed)
- [ ] Pull-to-refresh updates the session list
- [ ] Overview row: with more than one completed session, **Sessions completed** comes before **Upcoming Sessions**; with zero or one, Upcoming comes first
- [ ] Staff with **Attendance**: **Sessions completed → Needs action** lists unanswered, reported and waiting sessions; an absence shows **Send for approval**, and **Review** (with the answer filled in) for staff with **Approve attendance**
- [ ] After recording or confirming attendance, **Undo** shows for a minute and puts the session back
- [ ] Learning spaces quick-access row loads
- [ ] Support channel link is visible in the footer
- [ ] Family switcher (parent/guardian only) appears and works — see §10

---

## 4. Messages Screen

### 4.1 Channel List

- [ ] All, Direct Messages, Channels, and Supervised DMs tabs render
- [ ] Each row shows: avatar, name, last message preview, timestamp, unread badge
- [ ] Last message preview correctly labels rich content types (image, file, audio-recording, assignment, homework, session-booking, etc.)
- [ ] "Today" / "Yesterday" / absolute date timestamps display correctly
- [ ] Unread count badge disappears after opening the channel
- [ ] Pull-to-refresh updates the list
- [ ] Swipe a tile right: **Read** on an unread conversation clears its badge; **Unread** on a read one brings the unread treatment back
- [ ] Swipe a tile left: Hide/Show, Archive (staff only) and **More**; More and a long-press open the same actions sheet
- [ ] Actions sheet: Mark as read/unread, Notifications (shows the current mode; Normal, Mentions only, mute for 1h/8h/24h/1 week or until turned back on), Hide/Show, Archive (staff, with confirmation)
- [ ] Supervised inboxes only offer Hide; Notifications only appears when conversation notification controls are on
- [ ] Marking a classroom you aren't a member of as unread shows a clear message instead of failing silently
- [ ] Option sheets open as the system sheet (iOS sheet / Android bottom sheet): sized to their content, grabber, dimmed background fades in, drag down to dismiss — conversation actions, message long-press actions, attachment menu and the composer audience picker
- [ ] Recording a voice message can't be swiped away; Cancel stops the recording
- [ ] Message actions → "More reactions" swaps the compact emoji picker into the same sheet (no full-screen picker); the back arrow returns to the actions
- [ ] Conversation info → Notifications expands its choices in place (no second popup)
- [ ] Search is hidden on open with no flash — the list starts at the first conversation; pulling the list down reveals it below the tabs, and pulling further still refreshes (iOS and Android)
- [ ] Releasing halfway snaps the bar fully open or closed; a quick fling up from the top scrolls normally
- [ ] While typing — including when nothing matches — the bar stays put; the text stays when switching tabs
- [ ] × clears the text; Cancel clears it, closes the keyboard and tucks the bar away; dragging the list also closes the keyboard
- [ ] Short lists and the empty state can still pull the search into view
- [ ] Staff: All shows only classrooms you belong to or have posted in, and DMs with at least one message; Classrooms still lists every classroom
- [ ] Staff: Direct Messages lists parents and tutors by name only — no "Unnamed contact" rows, and someone still in onboarding doesn't appear until they finish

- [ ] Parent: Classrooms lists every class in one list, with no per-child tabs above it

### 4.2 Supervised DMs Tab (Guardian only)

- [ ] Only shows DMs where the child has access but the guardian does not
- [ ] Child's name is shown in the channel preview
- [ ] Supervised indicator is visible

---

## 5. Channel / Direct Message Conversation

### 5.1 Message List

- [ ] Messages load and display in correct chronological order
- [ ] Sender name and avatar are shown for each message
- [ ] Timestamps are accurate
- [ ] Date separator appears between messages on different days
- [ ] Deleted messages show a placeholder (not the original content)
- [ ] Rich attachments render: images, files, PDFs, audio recordings
- [ ] Lesson/homework/event/session-booking attachment cards display
- [ ] Scroll-to-bottom button appears when scrolled up
- [ ] Pull-to-refresh loads older messages
- [ ] Scrolling to the top never loads older messages on its own: a "Load earlier messages" link ("Load earlier posts" in feed classrooms) sits at the top; tapping it shows a bubble or post skeleton in its place, then the older messages appear above without the view jumping; once nothing older is left, "Start of the conversation" shows instead (DMs, channels and classrooms)
- [ ] Typed lists render as lists in DMs, channels and classrooms (classic and feed), with no flag: lines starting with `- `, `* `, `• `, `– `, `1. ` or `1) ` (also indented up to three spaces, or pasted with non-breaking spaces or Windows line breaks) show the marker **and the item text beside it**; a list straight after a sentence and the paragraphs after it keep their line breaks; text like `-5 degrees`, `*bold*` or `2024. …` is not read as a list; the same message reads the same on web
- [ ] The composer has no bold, italic or list buttons; whatever is typed (lists, `**bold**`, `*italic*`, links) is sent as written and displayed formatted
- [ ] Hostile text stays inert: `<b>hi</b>`, `<script>…</script>`, `javascript:alert(1)` and `[x](javascript:…)` show as plain text (never as HTML or a tappable link); only `http(s)://` and `www.` links are tappable, and unfamiliar sites ask before opening

### 5.2 Sending Messages

- [ ] Text message sends successfully and appears in the list
- [ ] An in-flight text message looks exactly like a sent one (pale leaf bubble, no "Sending…" label) and is replaced by the confirmed message without disappearing or blinking; uploads still show "Sending…"
- [ ] Failed-send state is shown on network error
- [ ] Composer layout: audience avatar on the left (classrooms and channels only), paperclip inside the field on the right, send button only once there is text or an attachment; no quick-emoji button
- [ ] Audience avatar is colour-coded — Everyone (leaf), Staff (periwinkle), Parents (peach), Tutors (lime), Students (pink); a person shows initials, several show "+N"
- [ ] Tapping the avatar opens "Who can see this message?": Everyone and whole groups pick and close; Staff and people tick without closing; Done closes; a private pick shows "Visible only to … and you" above the field
- [ ] No audience avatar in DMs, thread replies, quote replies or while editing
- [ ] File attachment picker opens from the paperclip and allows file selection
- [ ] Single file upload completes and renders in message list
- [ ] Multiple file upload completes
- [ ] Typing indicator is broadcast to the other participant while typing
- [ ] Typing indicator clears after ~4 seconds of no input

### 5.2.1 Instant Send (`enable-mobile-instant-send` on)

- [ ] A sent text message appears in the list the moment Send is tapped, looking exactly like your other messages (no dark-green pending bubble), in DMs, channels and classrooms (classic and feed themes)
- [ ] When the server confirms it, the message stays put — no flash, jump or duplicate
- [ ] Quote replies show the quoted message inline straight away; private (audience) messages show their audience label straight away
- [ ] Long-press and reactions do nothing until the message is confirmed
- [ ] On a network failure the message leaves the list: with `enable-message-send-reliability` on a "Not sent" row offers Retry (which sends it instantly again); with it off a "Failed to send" alert shows
- [ ] Thread replies are unchanged (they appear in the thread after sending)
- [ ] With the flag off, sending behaves as before

### 5.3 Receiving Real-Time Messages

- [ ] New message from the other participant appears without refresh
- [ ] Typing indicator ("X is typing...") shows when remote user is typing
- [ ] Typing indicator disappears correctly when they stop
- [ ] Reactions added by remote user update in real-time

### 5.4 Message Actions

- [ ] Long-press (or action button) opens the message actions sheet
- [ ] Emoji reaction can be toggled on/off
- [ ] The emoji picker is the same compact sheet everywhere: from the smiley under a message and from "More reactions" in the long-press menu (the menu stays its size and shows a back arrow)
- [ ] Tapping a person opens their profile as a compact preview sheet sized to its content, not a full-screen page
- [ ] "Session ready to join" (external providers, from the header Join, classroom info and session cards) is a native bottom sheet with a grabber; Join opens the meeting only after it has slid away, and dragging it down cancels
- [ ] iOS: Schedule send opens the date and time spinners in a native bottom sheet, including when opened from Scheduled messages
- [ ] Delete option removes the message (shows placeholder)
- [ ] Reply/thread option opens thread view (if implemented)

### 5.4.1 Thread Replies (`enable-thread-reply-focus` on)

- [ ] A thread with unread replies opens by itself in DMs, channels and class spaces (classic and feed themes); its new replies show a **New** tag, your own replies never do
- [ ] The tags stay while the thread is open, even after it is marked read; collapsing it keeps it closed until another reply arrives
- [ ] Tapping a thread-reply push opens the conversation, scrolls to the thread, opens it and highlights the reply for a few seconds — from a cold start and from the background
- [ ] Tapping a thread-reply item in the Inbox does the same
- [ ] After reading the thread on mobile, the matching item is read in the web inbox (and the reverse)
- [ ] With the flag off, threads stay closed and the old "New messages" divider shows

### 5.4.2 Thread Previews

- [ ] Opening a DM, channel or class space shows each open thread's newest two replies together with its parent message, with no second wave of replies loading in (classic and feed themes)
- [ ] Scrolling a threaded message off screen and back, or leaving and reopening the conversation, shows its replies straight away with no spinner
- [ ] "View N earlier replies" loads the older replies; in the classic theme each tap loads the next page, in the feed theme the first tap loads the rest of the thread
- [ ] A reply sent from another device appears in its thread and bumps the reply count without the whole conversation reloading; a new message, an edit, a delete and a reaction from another device each appear the same way
- [ ] Activity in another conversation of the same organisation does not refresh the open one

### 5.5 DM-Specific

- [ ] Participant online status is shown in the conversation header
- [ ] "Last seen" timestamp updates
- [ ] Supervised conversations show read-only notice and disable input

### 5.6 Channel Info Sheet

- [ ] Tapping the conversation or classroom header opens the info panel as a native sheet at about 60% height; dragging it (or scrolling its content) expands it to full height, and dragging down dismisses it
- [ ] Member list loads
- [ ] Channel name and description display correctly
- [ ] Per-channel notification preference is accessible

---

## 6. Notifications Settings

> Key file: [apps/mobile/app/(app)/settings/notifications.tsx](<../../apps/mobile/app/(app)/settings/notifications.tsx>)
> Key hook: [apps/mobile/src/hooks/use-push-toggle.ts](../../apps/mobile/src/hooks/use-push-toggle.ts)

### 6.1 Master Push Toggle

- [ ] Toggle correctly reflects current OS permission status on load
- [ ] **Enabled → Disabled**: toggling off revokes the push token in the database; device stops receiving push notifications
- [ ] **Disabled → Enabled** (permission previously granted): toggling on re-registers the push token; device resumes push notifications
- [ ] **Permission denied (blocked in OS)**: toggle is disabled and a message explains that the user must go to system settings
- [ ] iOS message for blocked permission is displayed correctly
- [ ] Android message for blocked permission is displayed correctly
- [ ] Loading/spinner state is visible while the toggle operation is in flight
- [ ] Rapid taps are debounced (only one operation fires)
- [ ] Returning from iOS Settings after granting permission refreshes the toggle state automatically (AppState listener)
- [ ] Error toast/message appears if the toggle operation fails

### 6.2 Per-Category Notification Preferences

- [ ] All notification categories load (with labels)
- [ ] Loading skeleton is shown before preferences arrive
- [ ] Each category toggle correctly mutes / unmutes that category
- [ ] Muted categories are visually distinct from active ones
- [ ] Preference persists after navigating away and back

---

## 7. Inbox / Activity Feed

- [ ] Activity feed loads with items grouped by date
- [ ] "All" and "Unread" tabs switch the view correctly
- [ ] "Mark all as read" button clears unread states
- [ ] Activity items show correct metadata (sender, content preview, timestamp)
- [ ] Tapping an activity item navigates to the relevant screen
- [ ] Pull-to-refresh loads new activities
- [ ] With `enable-thread-reply-focus` on: items are marked read after about a second on screen; items scrolled past quickly stay unread; nothing is marked read while another tab is in front or the app is in the background; returning to the Inbox reads the items already on screen

---

## 8. Account & Profile Settings

### 8.1 Account Screen

- [ ] User avatar, display name, and email are shown
- [ ] Settings menu items are all tappable and navigate correctly:
  - [ ] Edit Profile
  - [ ] Notifications
  - [ ] Privacy & Security
  - [ ] Appearance
  - [ ] Help & Support
- [ ] Sign Out button works and returns to Login

### 8.2 Edit Profile Screen

- [ ] Avatar is displayed with correct color (theme_key > seed palette)
- [ ] Display name is editable and saves correctly
- [ ] Role badge is shown

### 8.3 Account Info Screen

- [ ] Email shows verified/unverified badge
- [ ] Phone number displays if set
- [ ] Payment / subscription info renders (if applicable)

### 8.4 Appearance Screen

- [ ] System / Light / Dark mode options are presented
- [ ] Selecting a mode applies the theme immediately
- [ ] Selected mode persists after closing and reopening the app
- [ ] Timezone can be updated from this screen

---

## 9. Learning Spaces

- [ ] Spaces list screen loads with all accessible spaces
- [ ] Each space card shows title and subject
- [ ] Tapping a space navigates to its channel list
- [ ] Channels within a space load with correct subject badges
- [ ] Unread counts are shown per channel
- [ ] Sessions tab within a space channel shows upcoming / past sessions

### 9.1 Classroom Hero Header (`enable-mobile-classroom-hero-header` on)

- [ ] The header is a soft solid tint of the classroom's theme colour (pale in light mode, deep and muted in dark mode) running under the status bar, with rounded bottom corners and normal page text colours; no gradient
- [ ] The expanded header shows a subtle banner pattern on the right: the class's own subject icon scattered with soft rings and dots in the class colour; the title stays readable; the same class always gets the same pattern, different classes look different; it reads well in dark mode; the compact (collapsed) bar is plain
- [ ] It shows the subject (with the class icon in the class colour) above a large title, overlapping participant initials (up to five, then "+N") and a role summary such as "1 educator · 2 students"; you are not counted
- [ ] Back, Join (when a live session is set up) and the options button work; tapping the title opens classroom details
- [ ] Home session tiles and Classroom Join controls show a countdown (“Starts in 2h”) more than 10 minutes before class. On session tiles the countdown is still tappable: it shows the class's join link in a “Class starts in …” sheet without starting the session (or an alert when no link exists yet). In Classroom Sessions, only the first eligible upcoming session shows the control. Leave the screen open and verify Join enables at 10 minutes and, at the scheduled start, the button changes to “Join now” with a separate “Live now” status beside it (never inside the button), and the control moves to the next session at the scheduled end. The ended session shows “Recording” in Past.
- [ ] On both Messages and Sessions, a short swipe up slides the title area away under a compact top bar (back, class icon and name, actions) with the Messages/Sessions tabs pinned below it
- [ ] Scrolling back down keeps the header small; it only slides back once you reach the top and pull down (iOS: pull past the top; Android: release a drag at the top)
- [ ] Scrolling stays smooth while the header moves (the list does not jump or resize); the header ignores automatic scrolling such as jumping to a new message
- [ ] Opening the keyboard folds the header; closing it brings the header back
- [ ] The top of the history, the empty state, the loading state and the Upcoming/Past sub-tabs start below the header, not under it
- [ ] With the flag off, the classroom keeps the compact header

### 9.2 Screen Tours (`enable-mobile-app-tour` on)

Test once per role (parent, student, tutor, staff) on a fresh install or after clearing app data. Each tour appears about a second after first landing on its screen, and never again.

- [ ] Home: the overview row (upcoming and completed tiles together) → Messages tab → Notifications tab → Account tab → (parent with a linked child) the switch-account button → Support. When parent tiles lead the row, it scrolls to the session tiles before they are highlighted; on tablets the tab steps highlight the side rail
- [ ] Messages: All filter → Direct Messages filter → Classrooms filter, with role-specific text (parent, student, tutor, staff) → the first conversation (swipe left for more options, right for read or unread) → Mark all read. With no conversations, the swipe step is skipped
- [ ] Notifications: All tab → Classes tab → Payment tab → System tab → the first notification → Mark all read; with no notifications, the notification step is skipped
- [ ] Account: Personal card → Help → "Show me around the app" (scrolls into view); the "HELP" heading is fully visible above its card
- [ ] Account (parent with a linked child): Switch to child account → Personal card (Profile and Location) → Family card (scrolls into view) → Help. Without a linked child, the switch step is skipped
- [ ] Each step dims everything except its control, with a light ring around it; the card sits on the side with more room
- [ ] Back returns to the previous shown step; Skip tour ends it; Done on the last card ends it; relaunching does not repeat it
- [ ] Account → Help → "Show me around the app" opens a sheet: Your home screen, Messages, Notifications, Your account, Classrooms (hidden with no classrooms), each with a one-line description; picking one closes the sheet, then Home, Messages and Notifications switch to their tab and replay, Your account replays in place, Classrooms opens a classroom and replays
- [ ] "View as" a child: no tours and no Help section; signing in as that child shows the student tours
- [ ] Tablet (side rail) and Android 3-button / gesture navigation: rings line up
- [ ] VoiceOver / TalkBack or Reduce Motion on: each tour appears as a list sheet with "Got it" instead of the spotlight
- [ ] A tour never appears on top of What's New, the update banner or a push sheet (including the Notifications push nudge); whichever is showing finishes first
- [ ] With the flag off: no tours and no Help section

### 9.3 Classroom Tour (`enable-mobile-app-tour` on)

Test once per role (parent, student, tutor, staff).

- [ ] Opening any classroom for the first time starts the tour once; later visits do not
- [ ] Steps: welcome card → audience picker → paperclip → newest message → Sessions tab → going live → ⋮ more → after-class card (staff: welcome → Sessions → going live → ⋮ more → closing card); each role has its own wording
- [ ] The message step highlights the newest message just above the composer; press and hold on it shows reactions, Reply in thread, Save message and Copy text. In an empty classroom the step is skipped
- [ ] With `enable-channel-communications` off (or in a support channel), the audience step is skipped
- [ ] The ⋮ more step opens nothing by itself; tapping ⋮ afterwards shows Files, Saved and Members
- [ ] Going live highlights Join when a live session is ready; otherwise the "Next" chip (hero header on) or the Sessions tab
- [ ] Opening the classroom on the Sessions tab skips the audience, paperclip and message steps
- [ ] Opening a DM or channel never shows the classroom tour, and a DM underneath the classroom is never highlighted
- [ ] With the classroom hero header flag on and off, the Join and tab highlights line up

---

## 10. Family / Parental Controls

- [ ] Family switcher appears on Home and Account screens for parent/guardian accounts
- [ ] Switching to a child profile updates the view to show the child's context
- [ ] Unread counts per child profile are shown in the switcher
- [ ] Switching back to the parent profile restores the parent view
- [ ] A child's DMs are not visible when viewing another child's profile
- [ ] Supervised DMs show read-only notice; input is disabled
- [ ] Family settings screen lists all linked children
- [ ] Empty state is shown if no children are linked

---

## 11. Presence & Real-Time Features

- [ ] Online status indicator (green dot) shows for users who are currently active
- [ ] Offline users do not show the green dot
- [ ] "Last seen" timestamp is accurate
- [ ] Typing indicator timeout fires correctly (~4 seconds of inactivity)
- [ ] Typing throttle prevents spamming the server (max 1 broadcast per ~1.5 seconds)
- [ ] After a connection drop, real-time subscriptions recover and messages continue to appear

---

## 12. Theme & Appearance

- [ ] Light mode renders all screens without colour clashes
- [ ] Dark mode renders all screens without colour clashes
- [ ] System mode follows the device's dark/light setting
- [ ] Avatar colours match the user's assigned theme key (16 colour options)
- [ ] Seed-based avatar colour fallback is consistent per user
- [ ] Switching theme does not lose any in-progress data

---

## 13. Accessibility

- [ ] All interactive elements have accessible labels
- [ ] Buttons meet minimum touch target size
- [ ] Screen reader (VoiceOver / TalkBack) announces tab bar items correctly
- [ ] Switches announce their on/off state
- [ ] Notification toggle is accessible via screen reader
- [ ] Safe area is respected (content not hidden behind notch or home indicator)

---

## 14. Performance & Edge Cases

- [ ] App launches cold in under 3 seconds on a mid-range device
- [ ] Long channel/DM lists scroll smoothly (no frame drops)
- [ ] Large file attachment uploads do not freeze the UI
- [ ] Switching between tabs is instant (no full reload)
- [ ] App recovers gracefully from airplane mode → reconnect
- [ ] All screens show loading skeletons while data is fetching
- [ ] All screens show appropriate empty states when no data exists
- [ ] Error states display user-friendly messages (not raw error objects)

---

## 15. Automated Test Coverage Reference

The following automated tests already exist; run `pnpm test:mobile` from the repository root to verify:

| Test file                                | What it covers                                  |
| ---------------------------------------- | ----------------------------------------------- |
| `notifications-screen.test.tsx`          | Notifications settings UI rendering             |
| `use-push-toggle.test.ts`                | Push toggle hook (permission states, token ops) |
| `message-list.test.tsx`                  | Message list building and rendering             |
| `message-input.test.tsx`                 | Message input component                         |
| `message-item.test.tsx`                  | Individual message row                          |
| `typing-indicator.test.tsx`              | Typing indicator display                        |
| `auth-provider.test.tsx`                 | Auth flow                                       |
| `app-providers.test.tsx`                 | Provider integration                            |
| `analytics-provider.test.tsx`            | Analytics event tracking                        |
| `family-view-provider.test.tsx`          | Family switching logic                          |
| `use-activity-feed.test.ts`              | Activity feed hook                              |
| `use-supervised-direct-messages.test.ts` | Supervised DM filtering                         |
| `use-space-sessions.test.ts`             | Space session queries                           |
| `use-upcoming-sessions.test.ts`          | Upcoming sessions fetching                      |
| `use-tablet.test.ts`                     | Responsive layout detection                     |

---

## Sign-off

| Role | Name | Date | Status |
| ---- | ---- | ---- | ------ |
| QA   |      |      |        |
| Dev  |      |      |        |

### Location prefill and administrative areas

- [ ] "Use my current location" replaces the address fields with the detected place (clearing any state or postal code it cannot report), and a GPS region abbreviation such as NY selects New York. It also updates the Class times line: the geocoder's time zone on iOS, otherwise the phone's zone when the detected country uses it, otherwise the country's only zone. A multi-zone country with no match keeps the current zone and shows the amber warning.
- [ ] Location edge cases, on both iOS and Android: permission denied once (no Settings link) and permanently (Settings link opens the app's settings); iOS Location Services off (message and Settings link, no permission prompt); Android location off (system "turn on location" dialog; declining shows a link to the device location settings); airplane mode or no fix within 8 seconds (message, fields stay editable); a recent cached fix fills instantly; an Android phone without a geocoder (no Google Play services) shows the unavailable message; a small town with no city on Android fills the wider area; approximate location (iOS Precise off, Android approximate) still fills the city.
- [ ] A phone reporting UTC (emulators, automatic time zone off) shows Class times as "Not set" with Choose; UTC is not offered in the picker, and Continue asks for a time zone. Legacy IDs such as Asia/Calcutta are accepted and matched to their country. The OpenStreetMap credit only appears when address search is enabled.
- [ ] The time zone suggests only the country; City, State/Province and postal code stay empty until typed or filled by "Use my current location". Ambiguous countries remain unselected and editable.
- [ ] Countries with administrative-area data show a searchable, selected-state list; switching countries changes that list and resets the old region. Existing saved country/region pairs restore together correctly.

- [ ] All country, time-zone, and state/province selection sheets give the title and Close button comfortable clearance below the rounded top edge; title and search field remain horizontally aligned.

- [ ] Student and first-child birth years use the shared searchable sheet, with newest years first, no guessed default, selected checkmark, and Close. The range runs from the current device calendar year back 120 years and refreshes on opening or app resume, including after New Year. Selection returns the year; dismissal leaves the existing value unchanged.

- [ ] Onboarding has no separate time zone screen. The "Where are you based?" step shows a "Class times" line under the address fields: city, UTC offset and current local time (updated each minute), starting from the phone's time zone without asking for location. "Change" opens the searchable sheet with the phone's zone first, marked Suggested; each row shows its offset and current local time. Changing the zone suggests only the country, and only while City is empty. The OpenStreetMap credit sits under the address fields, above the Class times line. If the chosen country does not use that zone, the line turns amber and explains that class times will use the phone's zone unless changed. Continue saves the time zone and the address; a parent who left with either unsaved resumes on this step.
- [ ] Use my current location lives on the Your location step and asks for permission only when tapped. Success fills city, region, postal code and country and says "Filled in from your current location". A denial, an empty address lookup, or no GPS fix within 8 seconds stops the spinner and says the parent can type their address; Open location settings appears when the OS cannot prompt again.
