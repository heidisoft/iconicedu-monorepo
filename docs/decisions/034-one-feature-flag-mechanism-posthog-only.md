# ADR-034 — One feature flag mechanism for web, mobile and the API: PostHog only

**Date:** 2026-12-24
**Status:** Proposed
**Amended:** 2026-12-24 — each environment reads flags from the project its `POSTHOG_KEY` names
(Development locally, Production in production), not one project everywhere.

Changes how every flag in [Feature Flags](../codebase/FEATURE_FLAGS.md) is resolved. It doesn't change
which flags exist or what they gate.

---

## Context

The rule in AGENTS.md is that new user-facing behavior ships behind a flag that defaults off. In
practice, a flag's value depended on which surface asked and where it ran. Each surface had grown its
own way to turn flags on outside PostHog:

- **API:** `evaluateApiBooleanFlag` returned `true` without asking PostHog whenever the process
  _looked_ local: `APP_ENV` was local or preview, `development` outside CI, or any database or Supabase
  address pointed at localhost. Only two flags opted out (`allowLocalOverride: false`).
- **Web:** non-production builds read flags from a separate PostHog project (`POSTHOG_FLAGS_KEY`,
  `POSTHOG_FLAGS_HOST`). `ENABLE_CHANNEL_COMMUNICATIONS` forced one flag on, and `admin-job-storage`
  was read from `ENABLE_ADMIN_JOB_STORAGE` instead of PostHog.
- **Mobile:** 26 `EXPO_PUBLIC_ENABLE_*` fallbacks turned flags on whenever PostHog didn't. A second
  PostHog client read a separate flags project in development builds (`EXPO_PUBLIC_POSTHOG_FLAGS_*`).
- **Code:** the API and web each had their own copy of a PostHog OpenFeature provider, with slightly
  different rules for reading a value.

As a result:

- **Off was never tested.** Locally almost every API flag was on, so the default off path, the one
  real users get first, never ran on a developer's machine.
- **The surfaces disagreed.** The same flag could be on in the API (local override), off on web
  (PostHog), and on in the app (`.env` fallback) in the same session. That gives a hidden page whose
  API route accepts calls, which is the opposite of what production does.
- **Behavior depended on configuration.** Whether a flag was on depended on `.env` files nobody
  reviews. One of them (`EXPO_PUBLIC_ENABLE_SESSION_COMPLETION_CAROUSEL`) wasn't read by anything.
- **Everything was in two places.** Every new flag needed a PostHog flag, a mobile fallback, an example
  `.env` entry, and an inventory column for that fallback.

## Decision

1. **PostHog decides every flag, everywhere.** Each process reads flags from the PostHog project its
   one `POSTHOG_KEY` names, the same key it already sends analytics to. There is no second, flags-only
   key. In practice:
   - **Local and development builds:** the Development project.
   - **Production and PR previews:** the Production project. Previews take the same `POSTHOG_KEY`
     secret and are told apart by `app_env = preview`.

   Web, mobile and the API in one environment always share a key, so they always agree. No environment
   variable, local override, build setting or fallback turns a flag on. Removed:
   - the API's local or preview override and `allowLocalOverride`;
   - `POSTHOG_FLAGS_KEY`/`POSTHOG_FLAGS_HOST` and `EXPO_PUBLIC_POSTHOG_FLAGS_KEY`/`HOST`, along with
     mobile's second flags client;
   - every `EXPO_PUBLIC_ENABLE_*` fallback;
   - `ENABLE_CHANNEL_COMMUNICATIONS`;
   - `ENABLE_ADMIN_JOB_STORAGE` (now the PostHog flag `admin-job-storage`). **As built (2026-12-26):**
     that flag was later removed and job storage totals are always shown to `activity.view`.

2. **Fail closed.** No key, no person, a timeout, an error or an unknown flag all mean off.
3. **Environments are targeted in PostHog, not in code.** Every evaluation sends the person property
   `app_env`: `local`, `development`, `preview` or `production`.
   - **Source:** `APP_ENV`/`NEXT_PUBLIC_APP_ENV` (API), `NEXT_PUBLIC_APP_ENV` (web) or
     `EXPO_PUBLIC_APP_ENV` (mobile).
   - **When unset:** a production build counts as `production` and anything else as `local`, so a
     misconfigured deployment can never match a local-only condition.
   - **Usage:** turning a flag on in the Development project is enough to try it locally. In the
     Production project, add a release condition `app_env = preview` to try it in previews without
     releasing it. `app_env` also narrows a flag inside a project, for example local only.
4. **One catalogue, one evaluator.**
   - **Catalogue:** every key lives in `platformFeatureFlagKeys` (`@iconicedu/shared-types`),
     including keys only web reads.
   - **Evaluator:** the API and the web server share `evaluatePosthogBooleanFlag` in
     `@iconicedu/utils` (`/decide`, one value rule `parseFeatureFlagValue`, always sends `app_env`).
     OpenFeature is removed.
   - **Mobile:** reads flags through its one `posthog-react-native` client, uses the same value rule,
     and sends `app_env` with `setPersonPropertiesForFlags`.
5. **Tests don't use real flags.**
   - **Unit tests:** mock the evaluator or `useMobileFeatureFlag`.
   - **End-to-end scripts:** point `POSTHOG_KEY`/`POSTHOG_HOST` at a small stand-in PostHog that
     answers `/decide` with only the flags the flow needs.

## Alternatives considered

| Option                                                       | Why rejected                                                                                                                                                                  |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Keep env overrides, but make them consistent across surfaces | It keeps two sources of truth and still hides the off path locally. Every flag would still need one override per surface.                                                     |
| A separate flags-only key next to the analytics key          | That was the old setup (web and mobile only, never the API), so the surfaces could read different projects. One key per environment covers both analytics and flags.          |
| One PostHog project for every environment                    | Local and development traffic would mix with production analytics. Staff would configure the real rollout and developers' experiments in the same flag.                       |
| A local flags file (JSON) read by all three surfaces         | It's another source of truth outside review, and mobile can't read a server file. It also doesn't solve "which value is real".                                                |
| Keep OpenFeature as the abstraction                          | Two copies of one provider with only boolean support. A single shared function is smaller, and it can be replaced behind the same call sites if a vendor change ever happens. |

## Consequences

### Positive

- Locally, a flag is off until PostHog says otherwise, the same as for a new user in production.
  Developers see the default path first.
- The three surfaces agree, because in any environment they ask the same project with the same rule.
- Turning a flag on for an environment is a reviewed, auditable PostHog change, not a local file
  edit.
- New flags take fewer steps: a catalogue key, a PostHog flag and the call sites.

### Negative / trade-offs

- **Local setup:** a developer needs the Development project's key to see any flagged feature
  locally. Without a key, every flag is off.
- **Two projects:** every catalogue key has to exist in both Development and Production. A flag
  missing in one project is off there, which fails safe but can confuse.
- **Offline:** offline local development runs with every flag off.
- **Previews share Production:** preview evaluations reach the Production project. `app_env`
  keeps their targeting apart, but evaluation counts include them.
- **Unchanged identity:** distinct ids are still not the same on every surface. Web and most API checks
  use the profile id, mobile identifies by auth user id, and a few flags use `anonymous` or the
  organization. `app_env` targeting works on all of them; per-person targeting across surfaces needs a
  follow-up.

### Risks

- **Silent behavior change:** a developer who relied on the old overrides sees features vanish
  locally. The setup guide, the `.env` examples and the flag inventory explain why and how to target
  `app_env`.
- **End-to-end flows:** flows that relied on the API override now need their flags listed in the
  stand-in. The message audience flow now turns on `enable-channel-communications` explicitly.

## Follow-ups

- Align distinct ids across surfaces (profile id on mobile too, or a shared `auth_user_id` person
  property) so one person can be targeted everywhere.
- Run `pnpm check:posthog-flags` (every catalogue key, with a description, in both projects) in
  CI. That needs a read-only personal API key stored as a repository secret.
- Give `mobile-min-app-version` a payload in Development. It is inactive there and has none yet.
- Delete the retired flags the check lists outside the catalogue once PostHog shows no recent calls.
- Remove now-dead lines from local `.env` files (`EXPO_PUBLIC_ENABLE_*`, `ENABLE_*`,
  `POSTHOG_FLAGS_*`). They are ignored.

## References

- [Feature Flags](../codebase/FEATURE_FLAGS.md)
- `packages/utils/src/feature-flags.ts`, `apps/api/src/lib/flags/feature-flags.ts`,
  `apps/web/lib/flags/posthog-flags.ts`, `apps/mobile/src/lib/feature-flags.ts`
