# Coding Conventions

## Core Sections (Required)

### 1) Naming Rules

| Item               | Rule                                                                                         | Example                                                                                                      | Evidence                                                                                   |
| ------------------ | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| Files              | kebab-case everywhere (routes, components, services, hooks)                                  | `apps/mobile/src/providers/auth-provider.tsx`, `apps/api/src/modules/schedules/dto/replace-schedules.dto.ts` | Cross-app file sweep                                                                       |
| API modules        | `*.controller.ts` / `*.service.ts` / `*.module.ts` / `*.guard.ts`, DTOs in per-module `dto/` | `apps/api/src/modules/channels/channels.controller.ts`                                                       | `apps/api/src/modules/*`                                                                   |
| Functions/methods  | camelCase, verb-first for actions                                                            | `extractBearerToken()`, `resolveApiBaseUrl()`                                                                | `apps/api/src/lib/http/authenticated-request.ts`, `apps/mobile/src/lib/api/http-client.ts` |
| Types/interfaces   | `type` preferred for domain objects/unions; `interface` for component props/class contracts  | `type MessageVM = {...}` vs `type ButtonProps = {...}`                                                       | `packages/shared-types/src/vm/`                                                            |
| Constants/env vars | `SCREAMING_SNAKE_CASE` for env vars; grouped per-app `.env.example`                          | `INTERNAL_EVENTS_TOKEN`, `EXPO_PUBLIC_API_URL`                                                               | `apps/api/.env.example`, `apps/mobile/.env.example`                                        |

### 2) Formatting and Linting

- Formatter: Prettier `^3.7.2` — `singleQuote: true`, `semi: true`, `trailingComma: "all"`, `printWidth: 90`. Config: `.prettierrc`.
- Linter: ESLint `^9.39.1` flat config (`eslint.config.mjs`) built on shared presets in `packages/config-eslint` (`base`, `next`, `react-native`); `@typescript-eslint` `^8.48.0`.
- Most relevant enforced rules (from `eslint.config.mjs`): TypeScript parser with ES2020/module source type, React + React Hooks plugins active, `ignores` excludes `node_modules`, `dist`, `coverage`, `.next`, generated Next files.
- Run commands: `pnpm lint`, `pnpm lint:affected`, `pnpm lint:fix`, `pnpm format`, `pnpm format:check`.

#### Web theme colors

- Use the shared `Button` for standard actions. Custom filled action links and buttons use `bg-action`, `text-action-foreground`, and `hover:bg-action/85`, including dashboard and marketing calls to action.
- Highlight live-session date pills and the current calendar date with `bg-action` and `text-action-foreground`. Nested date labels inherit the foreground so unavailable states remain readable.
- Keep `primary` tokens for positive status indicators, live badges, and supporting accents. The action and primary palettes each have light and dark values in `packages/ui-web/src/styles/global.css`.
- `flag-exempt: theme-token consistency maintenance` applies when correcting existing control colors without changing available actions or their behavior.

### 3) Import and Module Conventions

- Path aliases (not relative-only): `@iconicedu/web/*`, `@iconicedu/api/*`, `@iconicedu/mobile/*`, `@iconicedu/ui-web/*`, `@iconicedu/ui-native/*`, `@iconicedu/shared-types(/*)`, `@iconicedu/utils(/*)` defined in `tsconfig.base.json`; mobile additionally uses `@/*` → `./src/*`.
- Alias vs relative: cross-package imports always use the `@iconicedu/*` alias (workspace packages are consumed via `workspace:*` dependency + alias, never relative `../../packages/...` reach-through).
- Cross-app import policy: **hard-forbidden** — `apps/web` and `apps/mobile` must never import from each other; shared code must move into a `packages/*` workspace (`AGENTS.md`).
- Public exports/barrel policy: `packages/shared-types` re-exports everything through `src/index.ts`; `packages/ui-web`/`packages/ui-native` are imported via subpath exports (e.g. `@iconicedu/ui-web/ui/button`) rather than one flat barrel.

### 4) Error and Logging Conventions

- API error strategy: single global `@Catch()` exception filter (`apps/api/src/observability/global-exception.filter.ts`) normalizes `HttpException` vs. unknown errors, attaches `requestId`/route/user context, calls `reportObservedError` (`@iconicedu/utils`) and `AnalyticsService.capture('api request failed', ...)`, and returns `{statusCode, message, timestamp, path, requestId}` to the client — no raw stack traces leave the API.
- API logging: plain NestJS `Logger` (no Winston/Pino) — `error` level for 5xx, `warn` otherwise; `RequestLoggingInterceptor` (`apps/api/src/observability/request-logging.interceptor.ts`) logs and captures analytics per request, flags slow requests via `API_SLOW_REQUEST_THRESHOLD_MS`.
- Web/mobile HTTP clients: throw a plain `Error` on non-OK responses (`API error {status}` or server-provided `message`); 204/empty/non-JSON responses resolve to `undefined` — no client-side retry/backoff observed.
- Sensitive-data redaction: `AGENTS.md` mandates user-safe error messages to clients with diagnostic detail retained server-side only; service-role keys and JWT secrets must never appear in logs, fixtures, or PRs.
- TypeScript null policy: database rows use `null` (matching Postgres), function parameters/optional fields use `undefined`; explicit `?? false` required where RN accessibility props reject `null`.

### Icons

- Use Lucide for interface icons: `lucide-react` on web and `lucide-react-native`
  on mobile. Keep brand artwork, decorative SVG patterns, and emoji content as assets.
- Reuse the same icon for the same action across toolbars, menus, and panels.
  Meeting controls use `Mic`/`MicOff`, `Video`/`VideoOff`, `MonitorUp`/`MonitorX`
  for screen sharing, `Share` for meeting invitations, `Users` for participants,
  `MessageSquare` for meeting chat, `Hand` for raised hands, `SmilePlus` for reactions,
  `Pencil` for whiteboard drawing, `Settings` for setup, `Ellipsis` for more controls,
  `Circle`/`Square` for starting/stopping recording, and `PhoneOff` for leaving.
  Use `ExternalLink` for opening another tab.
- Use `IconActionButton` from `@iconicedu/ui-web/ui/icon-action-button` for icon-only
  meeting actions. Its exported `IconActionButtonProps` interface requires an
  accessible `label` and icon content; the tooltip defaults to that label. Use
  `tooltip` to explain a disabled action or supply a more detailed description.
  Forward trigger props and refs through this primitive; do not add nested tooltip
  wrappers. Toggle actions supply `aria-pressed`; disclosure triggers retain their
  `aria-expanded`/`aria-haspopup` behavior. Visible text buttons and menu rows can
  use their visible labels directly.
- Meeting toolbar icons use 20 CSS pixels and a stroke width of 2. Compact media
  indicators and menu rows may use smaller icons appropriate to their context.

### 5) Testing Conventions

- Test file naming/location: co-located `*.test.ts(x)` (web, mobile) or `*.spec.ts` (API), next to the source file — not a separate `tests/` tree, with a small `apps/mobile/src/__tests__/` catch-all for cross-cutting cases.
- Mocking strategy: API specs `jest.mock(...)` the Supabase client factories rather than bootstrapping a full NestJS `TestingModule` (`@nestjs/testing` is a devDependency but not used in sampled specs); web/mobile tests use `vi.mock`/`jest.mock` for API clients and Supabase clients.
- Coverage expectation: `pnpm test:coverage` / `test:coverage:affected` exist at the root; no enforced numeric threshold found in `vitest.config.ts` or `jest.config.js` — `[TODO]` confirm whether one is enforced in CI beyond running the command.

### 6) Evidence

- `eslint.config.mjs`, `.prettierrc`, `tsconfig.base.json`
- `apps/api/src/observability/global-exception.filter.ts`, `apps/api/src/observability/request-logging.interceptor.ts`
- `apps/web/lib/api/http-client.ts`, `apps/mobile/src/lib/api/http-client.ts`

## Extended Sections (Optional)

### Known convention violations to clean up

- Global `ValidationPipe` registered in `apps/api/src/main.ts` but zero `class-validator` decorator usage found in `apps/api/src` — the declared validation convention (decorator-based DTOs) does not match actual practice (hand-rolled per-field checks). See [CONCERNS.md](CONCERNS.md).
- `apps/mobile/.env.example` comments say config is read via `Constants.expoConfig?.extra`, but `apps/mobile/src/lib/api/http-client.ts` and `apps/mobile/src/lib/supabase/client.ts` read `process.env.EXPO_PUBLIC_*` directly — both patterns coexist (`apps/mobile/src/providers/analytics-provider.tsx` uses `Constants.expoConfig?.extra` with a `process.env` fallback, which is the only file following the documented convention).

### Country-specific profile locations

Mobile onboarding uses `getCountryAddressFields` from `@iconicedu/shared-types` to display the supported city, region, and postal-code fields and their required status. The country-level metadata snapshot in `packages/shared-types/src/shared/country-address-metadata.ts` comes from [Google libaddressinput address metadata](https://chromium-i18n.appspot.com/ssl-address/data/US), with the upstream license alongside it. Refresh the snapshot when country formats change; preserve its attribution and validate the postal-code examples.

`PUT /profiles/:id/location` validates the complete location against the selected country's requirements using the authenticated session and RLS. Postal codes stay strings, including leading zeroes; unsupported fields are stored as null. Onboarding completeness uses the same API validation rules. This is format validation, not address or postal-code existence verification. City and postal code are saved to `profile_private_details`, readable only by the person and their guardians, once the session's update of the profile succeeds; see [profile and family management](../operations/profile-family-management.md).

Administrative-area lists in `country-regions.ts` use the same upstream metadata and include aliases for provider abbreviations and local names. Where available, mobile displays a searchable state/province/emirate picker; the API normalizes recognized region values to the displayed label and rejects unknown selections.

`GET /profiles/location-hint?timezone=...` is authenticated and enriches a known timezone city through Nominatim. Requests contain the representative city/country, never device coordinates. Lookups are deduplicated, throttled, bounded, and cached; ambiguity, provider errors, and unsupported timezone IDs keep the offline city/country hint. Only returned, format-valid postal codes are suggested. Users must review these editable hints because a timezone covers more than one actual address. Device location continues to prefill native reverse-geocoding results. Country changes reset the previous country's region; asynchronous timezone hints preserve user edits and cannot supersede a newer device-location request.

### Web admin page template

Every page under `apps/web/app/(app)/[orgSlug]/admin` uses the components in
`apps/web/components/admin/`:

- `AdminPageShell` for the dashboard header and page frame.
- `AdminPageHeading` for the page's only `h1`. It shows the icon the page has in its
  area's menu, so a new page only needs a menu entry; pass `icon` just for a record's own
  mark, such as a subject's. On a detail page, pass `back` for the
  link to the parent list and `badges` for status such as "Editing". Do not hand-roll
  a back button or heading.
- `AdminAreaMenu`, passed as the shell's `menu`, on every page an area's menu links
  to. Each area (Users, Classrooms, Channels, Assessments, Billing,
  Settings, System) has one grouped left-hand menu, defined in
  `components/admin/admin-area-menu.tsx`. The current URL picks the highlighted
  link. A page whose sections share one path (`?section=`) passes `activeId`.
  Payments settings live in the Settings menu, so no page shows two side menus.
  Settings holds choices about how the organization runs; System holds what runs and
  records it (job activity, tools, activity controls, the admin audit log). Activity
  controls and the audit log keep their `/admin/settings/…` addresses, so the menu
  highlights the entry with the longest matching path.
  Detail and "new" pages keep their area's menu, with the parent list highlighted,
  and add a back link, so editing feels like part of the same page. The org layout
  supplies the menu's flags through `AdminMenuProvider`.
- List areas (Users, Classrooms, Channels) offer preset views in their menu as
  `?view=` links. A view fixes one filter (role, status or type), so that filter
  is not offered on the list, and each view saves its own filters. Views only use
  filters the list endpoint supports; a new filter goes into an `apps/api` list
  endpoint, never into a legacy web route. The Channels list already loads from
  `GET /admin/channels/:orgId` (type, purpose, status, participant and search,
  paged in the database). Each area defines its views in a
  `*-views.ts` module, using the helpers in `components/admin/admin-list-views.ts`.
- A list's edit and "new" links carry `?from=<view>`, always, including `all`. The
  editor highlights that view in the menu and returns to it from Back, Cancel and
  Save. An editor opened by a direct link falls back to a sensible view, such as
  the person's role or the channel's type.
- An editor with several sections (users, classrooms, channels) shows them as a
  horizontal tab bar (`AdminEditorTabList` in `components/admin/admin-editor-tabs.tsx`),
  never as a second side menu. The open tab is kept in `?tab=`. When one Save covers
  every tab, keep all tabs mounted (`forceMount`). On a failed save, open the first
  tab with an error and mark it.
- Every admin route that loads data has a `loading.tsx` that renders
  `AdminPageLoading` (`components/admin/admin-page-loading.tsx`) with its title,
  area and the skeleton variant closest to the page (`list`, `table`, `filters`,
  `tabs`, `stats`, `tiles`, `settings`, `detail`, `editor`, `profile-editor`, `form`,
  `overview`). It keeps the area's real side menu, which reads `?view=`/`?from=`
  so the right item stays highlighted. Lists loaded in the browser show
  `AdminLoadingBar` while fetching, `AdminRowsSkeleton` (or
  `AdminTableRowsSkeleton` inside a table) on the first load, and dim existing
  rows on a refresh (`ADMIN_LIST_REFRESHING_CLASS`), never a spinner over
  the card.
- A member page that loads data has its own skeleton, kept beside it (for example
  `billing/billing-skeleton.tsx`) and wrapped in `LoadingRegion` so the wait is
  announced once. Use the same skeleton in `loading.tsx`, the `Suspense` fallback and
  the component's own first load, with the page's responsive classes, so nothing
  jumps between them. Hide it when the load fails. A new page without one falls back
  to `PageLoading` (`components/page-loading.tsx`), which keeps the sidebar and shows
  a neutral or chat-shaped skeleton.
- Mobile screens do the same with `apps/mobile/src/components/skeletons`: build from
  `PulseBox` inside `SkeletonRegion`, reuse the screen's card styles, and keep widths
  flexible so tablets fit. Keep spinners for buttons and for loading more rows.
- The logo is the workspace menu (`WorkspaceMenu` in ui-web): the person's workspaces,
  **Create workspace** for owners, then the Administration areas, which are not in the
  sidebar itself. There is one row per area, built by
  `apps/web/lib/data/admin-menu-sections.ts`, and each row only links to its area.
  The area's pages are in its side menu on the page (`buildAdminAreaGroups`), so add a new
  admin page there. An area stays highlighted on its other paths (`activePaths`).
- Staff see the last five other classrooms they opened under **Recently opened**, and the
  classroom search lists those first (`use-recent-classrooms.ts`). The ids are kept in the
  browser, per workspace and profile, so they do not follow the person to another device.
- A workspace is an organization, and a person has one account in each of theirs. Where
  the workspace is known, look the account up with it (`getAccountByAuthUserIdInOrg`, or
  `org_id` in the API); never `.single()` on `auth_user_id` alone. Web requests that name
  none use the workspace of the page that made them (`lib/org/request-workspace.ts`, set
  in the middleware), then the person's first. The mobile app always opens the first. In
  SQL, access rules use `account_id = any(current_account_ids())` and record stamps use
  `current_account_id_in_org(org_id)`.
- Workspaces are created by `POST /orgs/bootstrap`, for people who already own one (or
  when none exists yet). The form collects what General settings holds plus the address
  and currency, and creation also adds the default subjects, Live Support and the first
  billing rules. Billing rules cannot be deleted, so they stay the last step: a failure
  before them removes the half-made workspace. A new top-level web route must be added to
  `RESERVED_WORKSPACE_SLUGS` in shared-types; a test fails until it is.
- The sidebar's
  **Channels** (`lib/sidebar/sidebar-channels.ts`) are Live Support first, then every
  active channel that is public or that the person belongs to, so a private staff-only
  channel appears for its members with no sidebar change. **Direct messages** has a
  search that opens a conversation or starts one with anyone in the API's contact
  directory, for every role including students, and staff with `classrooms.view` can search every classroom while the list
  itself shows only those they belong to.
- Home is `[orgSlug]/staff-home` for staff profiles and `[orgSlug]/member-home` for
  parents, students and tutors. Both use `[orgSlug]/home` for the session list,
  which can join a session from 24 hours before it starts, whatever the calendar day. Parents
  and tutors follow **Change in classroom** there to change their own booked lessons. A
  parent sees only their own children's names in a group session. The staff totals and
  **Needs attention** list come from `GET /orgs/:orgId/staff-home`, which counts only what
  the caller's permissions cover. To add an item, add its kind in shared-types, its check
  in `StaffHomeService` with every permission the page it opens needs, and its wording in
  `staff-home-model.ts`. A check that fails is reported as incomplete, never as nothing
  waiting.
- Every admin form is built from the shared kit in
  `components/admin/admin-form.tsx` on top of the ui-web `Field` primitives,
  never from hand-styled `Label`/`<label>`/`<p>` wrappers:
  - each control sits in `AdminField` (`id`, `label`, `description`, `error`,
    `required`), and the control takes the same `id`. Group fields with
    `AdminFieldGroup` (`columns={2}` for short fields side by side) or a
    `FieldSet` with a `FieldLegend` for a titled section;
  - checkboxes use `AdminToggleField` (control first, then its label); settings
    turned on or off use `AdminSwitchField` (label and description left, switch
    right). Native selects and checkboxes inside `FormData` forms use
    `AdminNativeSelect` and `AdminNativeCheckbox`;
  - mark required fields with `required`, which draws the marker in CSS so the
    label text stays the field's name. Do not write "(optional)" or
    "(required)" in labels;
  - an error about one field goes to that field's `error`, which outlines the
    control in red (`AdminField` gives it `aria-invalid` and points
    `aria-describedby` at the error, so forms don't wire that up). An API
    error about one field says which in its body (`{ message, field }`), and
    the form shows it on that field. An error about the whole form, or a
    confirmation, goes to `AdminFormStatus` above the buttons;
  - submit with a real `<form onSubmit>` so Enter works. The primary button is
    `AdminSubmitButton` (`pending`, `pendingLabel`), never a hand-made spinner.
    Buttons end the form in `AdminFormActions`, right-aligned, with an outline
    Cancel before the primary button; full-page editors pass `divider`, and
    dialogs use `DialogFooter` with the same order;
  - a short form on one line (a reason and a button, a filter row) uses
    `adminFieldRowClass` on the `<form>`.
    The user editor keeps its sticky `ProfileSaveBar`, because it tracks unsaved
    changes across tabs.
- Admin list rows end with `AdminRowActions` (`apps/web/components/admin/admin-row-actions.tsx`):
  one Edit button, then a "More actions" menu for everything else (archive,
  hide, send message…), with the destructive item last as
  `variant="destructive"`. Do not add more icon buttons beside Edit.
- Paged admin lists end with `AdminListPagination` (range, numbered pages with
  the current one filled in). Their toolbar `AdminFilterBar` gets `pagination`
  (a "Page 2 of 7" badge) and `onClear`/`canClear` from `useAdminListState`'s
  `resetFilters`/`hasChanges`, so a remembered page past the first can always
  be cleared. Every admin table, `<Table>` or raw `<table>`, uses
  `ADMIN_TABLE_CLASS` and sits in no `overflow-x-auto` wrapper.
- Every currency picker takes its options from `currencyOptions()` in
  `@iconicedu/utils` ("AUD · Australian Dollar"), or `currencyOptionsWith(saved)`
  so a saved code always shows. Never type a currency into a free-text field or
  keep a local currency list. Long admin forms group related fields in a
  titled `FieldSet` (as in billing settings) and use a select wherever the
  answer is one of a known list (currency, timezone via `timezoneOptionsWith`
  in `apps/web/components/admin/option-lists.ts`, a small count).
- Staff forms never ask for a pasted UUID. Pick families, guardians, learners,
  subjects, tutors, classrooms and enrollments with `LookupSelect` and
  `lookupOptions` (`apps/web/components/admin/lookup-select.tsx`), fed by
  `useBillingLookups` from `GET /billing/:orgId/lookups`. It falls back to an ID
  input while the names are unavailable.
- Admin settings that hold a list of records (effective-dated billing settings,
  offerings, rates, discounts, tax, receipt details, manual exchange rates)
  look like the users and classrooms pages: an `AdminEditorPanel` with an add
  button, the records in an admin table, and the form in a dialog. Editing a
  row opens the same form filled from that row; for effective-dated settings it
  publishes a new version rather than changing the old one.
- Admin pages use the same surfaces as the user editor, never a ui-web `Card`
  or a hand-styled `rounded-md border p-3` box:
  - a section of a page is an `AdminEditorPanel` (an `h2` in `text-base`, a
    description and actions on the right). Its groups of fields or read-only
    facts are `AdminEditorCard`s (`title`, `description`, `actions` and
    `bodyClassName`, for example `ADMIN_EDITOR_FIELD_GRID`). The card is a
    `<section>` named by its title, so tests find it with
    `getByRole('region', { name })`;
  - records are an admin table inside `AdminTableCard`
    (`components/admin/admin-table-card.tsx`). The search and filters go in its
    `toolbar`, and the paging or a "Next page" button goes in its `footer`. An empty
    or unavailable section shows `AdminEmptyState`, not a loose sentence;
  - rows that need their own inline form or buttons (approve a refund, void a
    bill) stay a `<ul className={ADMIN_LIST_CLASS}>` with
    `ADMIN_LIST_ITEM_CLASS` items, one card with divided rows. A preview or a
    small sub-form outside a panel uses `ADMIN_SURFACE_CLASS`. These constants
    live in `components/admin/admin-table.ts`;
  - read-only facts are a `<dl>` of small muted labels over values, in a
    two-to-four column grid, not "Label: value" lines.
- Shared navigation in `packages/ui-web` uses `AppLink`, never a plain `<a>` for
  an in-app URL; the web app backs it with `next/link` so a click is a
  client-side route change and the target's `loading.tsx` shows at once.
- Every admin page belongs to a permission (ADR-010). Its API routes call
  `requireAdminAccount(authUserId, orgId, '<permission>')` (or `requireBillingStaff`).
  A new area also adds its path to `ADMIN_PATH_PERMISSIONS` in
  `apps/web/lib/admin/admin-permissions.ts`, a `layout.tsx` that calls
  `requireAdminPermission`, and a permission check in its menu entries. The web
  middleware (`apps/web/lib/admin/admin-route-gate.ts`) checks every `/<org>/admin…`
  request against that map before the page renders (`GET /org-access/slug/:orgSlug/me`):
  signed in without the permission gets a 403 with none of the page, and when access
  cannot be checked a 503, never the page. Layouts check again but run after streaming
  starts, so on their own they can only redirect a page already sent. Menus and layouts
  only hide things; the API decides. Role changes go through
  `/org-roles/:orgId`; never write `user_roles` from the web.

### Admin reports

Reports live at `/<org>/admin/reports/<report>` (ADR-022). The API decides what a report
contains and returns one `ReportVM` (metrics, charts, tables); the web has one generic view
for all of them. To add a report:

1. Add its id to `REPORT_IDS` and its permission to `REPORT_PERMISSIONS`
   (`packages/shared-types/src/vm/reports.ts`), and the `reports.*` key with its label to
   `payloads/org-access.ts`. If it shows money, also add the key to
   `OWNER_GRANTED_PERMISSION_KEYS`.
2. Load rows in `apps/api/src/modules/reports/report-data.ts`, always filtered by
   organization, and build the report in a pure function so it can be tested without a
   database. Wire it into `reports.service.ts`.
3. List it in `admin/reports/report-sections.ts` and describe its shape in
   `report-skeleton.tsx`.

Charts use `stacked` for parts of a total over time, `columns` to compare two amounts,
`line` for a count of distinct people, `bars` for categories, and `heatmap` for weekday by
hour. Use at most three series: they take `--data-1` to `--data-3` in that order, which were
checked for color blindness together. Every chart over time has a table view. Amounts are
always in one currency; never add currencies together. Days follow the organization's
billing timezone.

### Native popup spacing

Keep existing section layouts when adding mobile editing. Standalone page-sheet
editors and selection lists use `SheetContent` from `@iconicedu/ui-native`: a sheet-local
safe-area provider, 24-point top spacing, and left/right/bottom safe-area edges.
Do not reuse the presenting screen’s top inset inside an iOS page sheet. Use
20-point horizontal content gutters and at least 44-point action/close targets.
Custom bottom sheets include home-indicator clearance plus 16 points of breathing
room; centered dialogs include safe-area clearance and 20-point outer gutters.
Keep system photo, camera, and confirmation dialogs native. Preserve edge-to-edge
media viewers, applying safe areas to their controls rather than the media.

Native popup headers place Close/Cancel on the left and Edit/Save/Done on the
right. Center a sheet title between equally sized action areas. Keep section
Edit actions at the right of their existing heading and the photo Edit action
below the image. Do not move search-clear controls: they belong inside the
search field. Use the system-provided action order for native alerts and pickers.

### Option and action sheets

Mobile slide-up panels, including messaging, profile and family editors,
notification prompts, and onboarding selection lists, use the platform sheet through
`<NativeSheet>` (`apps/mobile/src/components/sheets/native-sheet.tsx`). It
presents a keyed `/sheet` form-sheet route in the root navigator (available during
onboarding and after sign-in; fit-to-content, system grabber, native
dimming, drag and spring on iOS and Android) and streams the caller's children
into it, so state and callbacks stay with the caller. Build the content from
`option-sheet.tsx`: `SheetHeader`, `OptionRow` with a colour-coded `OptionIcon`
(theme tones only), `SheetSectionLabel` and `SheetPrimaryButton`. Put long lists in `SheetScrollArea`: react-native-screens
stretches the first scroll view it finds to the whole form sheet, so the `/sheet`
route starts with an empty anchor view and the scroll area disables iOS's
automatic content insets. The native screen owns the sheet background; keep the
measured content container transparent so its bottom edge cannot cover iOS's
floating sheet corners. Leave the iOS corner radius at the system default.
Android uses a 28-point top radius, a decorative handle over the native bottom
sheet, and navigation-bar and horizontal safe-area clearance. Full-height
editors also reserve the bottom safe area; iOS fit-to-content sheets already
include it in their native detent.

Do not hand-roll a transparent `Modal` with a sliding overlay for these lists.
`<NativeSheet>` cannot open above another React Native `Modal` (the route would
present behind it), so convert parent panels too. Simple choices may update in place, as the
notification picker does in the conversation info sheet. To
present something else after a sheet closes, wait for `onDidDismiss`. Use
`fullScreen` on `NativeSheet` for the largest native detent and a flex layout
for scrollable editors. Full-screen sheets open the `/sheet-full` route, which is
registered with the large detent so tall forms are sized correctly from the
first frame. Switching a fit-to-content sheet to the large detent after it
appears clips the bottom and stops its scroll view from scrolling. Message reactions expand the same sheet to show an
embedded emoji picker; profile item and section editors use that full-height
presentation too. Embed selection lists rather than stacking another modal.
Nested editors push another keyed native sheet, preserving the parent route and
its draft state until the child closes. Closing a parent also dismisses its child
routes. Never replace another caller's content in place. The app's
`native-selection-sheet.tsx` adapter wraps the shared selection content; use that
adapter for mobile pickers. Keep centered confirmations, system pickers, and
full-screen media viewers in their appropriate presentations.

Profile previews fetch the current profile photo instead of relying on the avatar
embedded in an older message. Render stored photo values through `AvatarImage`
so private storage paths are signed and unavailable photos fall back to initials.
Component tests render sheet content inline
through the mock in `apps/mobile/jest.setup.js`.
