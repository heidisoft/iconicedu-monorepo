# ADR-039 — Remove the service-role key from web

**Date:** 2026-12-26
**Status:** Accepted 2026-12-26; steps 1 and 2 built

Makes the decision [ADR-038](038-finish-moving-frontend-table-access-to-the-api.md) §4 left
for later. It changes none of [ADR-004](004-api-first-frontend-boundary.md)'s rules; it removes
a credential that those rules already leave web no use for.

---

## Context

The Supabase service-role key bypasses row-level security on every table, function and storage
bucket. ADR-004 makes `apps/api` the only owner of privileged operations, and ADR-038 moved
every table read and write out of the frontends. When ADR-038 started, web used the service role
in 17 files, some for auth administration and storage rather than tables, so removing the key
was deferred until those were gone.

They are gone. On 2026-12-26:

- No web app code creates a service-role client. `apps/web/lib/supabase/service.ts` and
  `getServiceWebEnv` in `apps/web/lib/config/env.ts` remain, but only `env.test.ts` and three
  tests that still mock the client refer to them.
- Web makes no `auth.admin` call. Mobile holds no service-role key at all.
- Web's end-to-end harnesses (`apps/web/e2e/*` and `apps/web/scripts/*-e2e.mjs`) use the
  local stack's key from `supabase status` to seed and inspect data. They run on a developer's
  machine against a local database, never in a deployed web app.

The key is still given to web, though:

- **Production:** the `vercel` target of `ops/env/production.env.json` lists
  `SUPABASE_SERVICE_ROLE_KEY`, and the production sync in `ci.yml` writes it to the Vercel
  project.
- **CI builds:** the `bundle-size` and `build` jobs export it to every step. The value is the
  `SUPABASE_SERVICE_ROLE_KEY` repository secret when that is set, and a placeholder otherwise.
  Both jobs build web and the API in one `turbo run build`.
- **Local:** `apps/web/.env.local.example` asks for it, and `docs/codebase/STACK.md` lists it as
  a web variable.

The documentation disagrees with itself. The reference table in
`docs/operations/deployment.md` already marks the key as API-only, while the manifest that
production follows still sends it to Vercel.

Two facts shape how it is removed:

- The production sync only writes the keys the manifest lists. It deletes a key before
  rewriting it, but never deletes a key the manifest dropped. Removing the entry leaves the old
  value in Vercel.
- `env.ts` mentions a Vercel and Supabase connector. If that integration is installed on the
  Vercel project, it injects `SUPABASE_SERVICE_ROLE_KEY` itself, whatever the manifest says.

A key that no code uses still counts: anything that can read web's server environment can read
it. That includes a dependency compromised at run time, a server-side bug that reflects
environment values, or a build log. Web is the larger target of the two servers. It renders
pages, has many routes and pulls in more third-party code than the API. Holding a credential
that bypasses every database rule there gains nothing.

## Decision

Web never holds the service-role key: not in code, not in any deployed environment, not in its
example env file. A guard keeps it out. The key stays with `apps/api`, the Supabase edge
functions and local test harnesses.

### 1. Delete the code (one change)

- Delete `apps/web/lib/supabase/service.ts`, `getServiceWebEnv` and `getServiceRoleKey` from
  `env.ts`, with their tests in `env.test.ts`.
- Remove the stale `vi.mock('@iconicedu/web/lib/supabase/service', …)` calls from the tests
  that still have them.
- Add a guard, `pnpm guard:frontend-service-role`, run in `prepush:check`, `pnpm ci` and CI with
  its own tests. It fails when app code in `apps/web` or `apps/mobile` names the key in an
  identifier or string (`SUPABASE_SERVICE_ROLE_KEY`, `SERVICE_ROLE_KEY`, `serviceRoleKey`; any
  case, with or without underscores), or imports, re-exports, `import()`s or `require`s a module
  whose path ends in `supabase/service`. It reads `.ts`, `.tsx` and JavaScript files, ignores
  comments, and skips `e2e/`, `scripts/` and test files, which use the local key on purpose.
  Like the table guard, it has no baseline and no exception list.

Built on 2026-12-26. The guard's tests were written first and failed against the tree: the guard
found `getServiceRoleKey` and the key's name in `env.ts`, and the client in `service.ts`. Both
are deleted, with the two stale mocks, and the tree test now passes. The test that checks the
classroom save never touches the service client was kept: it still says something true.

### 2. Stop sending it (the next change)

- Remove `SUPABASE_SERVICE_ROLE_KEY` from the `vercel` target of
  `ops/env/production.env.json`.
- Remove it from the `bundle-size` and `build` jobs in `ci.yml` once both builds there, web and
  the API, are shown to pass without it. Neither should read it at build time. If the API build
  turns out to need it, set it only on the API's build step, not on the whole job.
- Remove it from `apps/web/.env.local.example` and from the web list in `STACK.md`.
- Teach the production sync to refuse the key: after writing the `vercel` values, it lists the
  Vercel project's env and fails if `SUPABASE_SERVICE_ROLE_KEY` is present for any target. A
  key that comes back through the dashboard or an integration then fails the deploy instead of
  staying unnoticed.

Built on 2026-12-26, with one departure from the plan. The planned check could not ship as
written: until step 3 removed the key by hand, it would fail the same production deploy that
step 3 waits for. So the sync deletes the key itself instead of only failing on it:

- The manifest has a `vercelForbidden` list (today only `SUPABASE_SERVICE_ROLE_KEY`). The
  renderer refuses a manifest whose `vercel` array names one.
- After writing the `vercel` values, the sync lists the project's variables for every target,
  deletes each forbidden one with a warning that names it, then lists again and fails if any
  remains. `scripts/vercel-forbidden-env.mjs` picks them out of Vercel's response, and fails on
  a response that is not an env list, so an API error never reads as "nothing to remove".
- Deleting is safe for the deployment already running: Vercel fixes a deployment's variables
  when it is built, so the change reaches only the next deployment, which is built from code
  that no longer reads the key.
- This is still a check on named keys, not the rejected "delete every key not in the
  manifest" rule. A key that comes back is removed and reported on every deploy.

The head `build` job no longer sets the key. The `bundle-size` job also builds the base branch,
which can predate step 1, so its base build keeps a placeholder value but never the real
secret. Remove that line once `main` includes step 1. Web was built locally with the key empty,
and its server output never names it. The API build reads no environment at build time.

The deployment tests (`pnpm test:deployment:live-sessions`) cover the manifest, the renderer's
refusal and the new script. CI did not run them before; the workflow-script step now does.

### 3. Delete it from Vercel (once, after the change is deployed)

- Deploy the change, and check that production web works without reading the key.
- Delete `SUPABASE_SERVICE_ROLE_KEY` from the Vercel project for production, preview and
  development.
- If the Vercel and Supabase integration is installed, disconnect it or turn off its variable
  sync. The manifest already sets every Supabase value web needs, so web loses nothing.
- Record the step in `docs/operations/deployment.md` and make the reference table, manifest and
  `STACK.md` agree.

The next production sync then proves the key is gone: the check from step 2 passes.

Since step 2 deletes the key itself, the first production deploy after it does the deletion.
What is left of step 3 is to check that production web works after that deploy, to look for a
Supabase–Vercel integration and turn off its variable sync, and to confirm the deploy's warning
does not come back on the next one. The checklist is in `docs/operations/deployment.md`
("First production deploy without web's service-role key").

Two things found while writing it. On 2026-12-26, `main` still used the service-role client in
20 web files, including the sign-in and sign-up pages, so the key must not be deleted by hand
before the change reaches production. And a rollback must promote an earlier deployment, not
redeploy an old commit: a commit from before step 1 would build without the key and fail at
sign-in.

### 4. The key is not rotated now

Web held the key in production, but nothing points to a leak. The project uses Supabase's
legacy JWT keys, where the service-role key is signed with the project's JWT secret. Rotating
it means a new JWT secret, which signs everyone out and changes the anon key built into the
mobile app. Rotation belongs with moving to Supabase's separate secret API keys, which rotate
one at a time. That is a separate decision. If any sign of exposure turns up, rotate at once
whatever it costs.

## Alternatives considered

| Option                                                              | Why rejected                                                                                                                                                                        |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Leave the key and delete only the unused code                       | Code is only half of it. The value would still sit in web's production environment, readable by anything that runs there.                                                           |
| Remove it from the manifest only                                    | The sync never deletes a key the manifest dropped, so the old value stays in Vercel and the change looks done when it isn't.                                                        |
| Give the sync a general "delete every key not in the manifest" rule | It would also delete values set by hand or by Vercel itself, such as system variables and integration values. A named check for one key says exactly what must never be there.      |
| Rotate the key as part of this change                               | With legacy JWT keys, rotation signs everyone out and changes the anon key in mobile builds. Nothing points to a leak. It belongs with the move to Supabase's separate secret keys. |
| No guard; rely on review                                            | The table guard showed that a rule without a check drifts. A new service-role import in web would pass review easily, because it looks like ordinary setup.                         |

## Consequences

### Positive

- Web can no longer bypass row-level security, even if its server is compromised, its code has
  a bug, or a developer adds a shortcut. Every privileged action goes through the API, which
  checks who is asking.
- The documentation, the manifest and the deployed environment agree, and the production sync
  checks it on every deploy.
- One credential fewer to manage for the Vercel project.

### Negative / trade-offs

- A web feature that needs a privileged action needs an API endpoint first, even a small one.
  That is already ADR-004's rule; the guard only makes it impossible to get around.
- The production sync makes one more Vercel API call per deploy.
- The Vercel deletion is a manual step, done once, outside a pull request.

### Risks

- **Something still reads the key at run time** in a way the search missed, for example through
  a dynamic `process.env` lookup. Step 3 deploys before deleting, and `getServiceWebEnv` throws
  when the key is missing, so anything left would fail loudly in the deployed check rather than
  silently.
- **The integration re-adds the key** after it is deleted. The sync check in step 2 fails the
  next deploy if it does.
- **The e2e harnesses lose the key** if someone reads the guard as covering them. The guard
  skips `e2e/` and `scripts/` explicitly, and its tests prove both cases.

## References

- [ADR-004](004-api-first-frontend-boundary.md): API-first frontend data boundary
- [ADR-038](038-finish-moving-frontend-table-access-to-the-api.md) §4: the decision deferred
  here
- `ops/env/production.env.json` and the production sync in `.github/workflows/ci.yml`
- [Deployment](../operations/deployment.md): environment variables reference
