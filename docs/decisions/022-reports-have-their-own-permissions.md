# ADR-022 — Reports have their own role permissions

**Date:** 2026-12-16
**Status:** Accepted (built 2026-12-16)

Extends [ADR-014](014-granular-billing-permissions.md): the finance report follows its
owner-only rule.

---

## Context

Reports bring together data from areas with separate permissions: sessions, people,
enrollments, tutors, tests and money. Tying each report to the area it reads would mean that
someone who only needs the numbers also gets the screens that change things. One permission
for all reports would show tutor performance and revenue to anyone who may see attendance.

## Decision

1. **A `reports` area in roles, with its own section on the roles screen.** `reports.view`
   opens Reports and the overview. `reports.sessions`, `reports.people`,
   `reports.enrollments`, `reports.tutors`, `reports.learning` and `reports.finance` each
   open one report. `reports.export` allows downloading a table as CSV, for reports the
   person can already open. As in other areas, any of them includes view.
2. **Only owners give or take away `reports.finance`**, as for billing permissions, because
   it shows the same amounts.
3. **The overview holds totals only.** It names nobody, and its money tiles and chart are
   left out without `reports.finance`.
4. **Defaults:** owners have everything; Admin has everything but finance; Staff has view,
   sessions and people.
5. **The API enforces this** on each report and each export. The web menu, middleware and
   pages only hide what the API would refuse.
6. **No feature flag.** Reports is available as soon as it ships; role permissions decide who
   sees it.

## Alternatives considered

| Option                                        | Why rejected                                                                     |
| --------------------------------------------- | -------------------------------------------------------------------------------- |
| Reuse each area's view permission             | Seeing numbers would require access to the screens behind them, and the reverse. |
| One `reports.view` for everything             | Shows revenue and tutor comparisons to anyone who needs attendance.              |
| Show finance to anyone with `billing.view`    | Front desk staff who look up bills would also see margin and tutor cost.         |
| Add the keys to customized roles by migration | Widens access in roles an owner deliberately narrowed.                           |

## Consequences

- An organization can give someone reports without any other admin access.
- Organizations that customized Admin or Staff, and every custom role, start without report
  permissions until someone ticks them.
- A person's name can appear in a report even when the reader has no `users.view`; the
  permission descriptions on the roles screen say what each report shows.

## References

- `packages/shared-types/src/vm/reports.ts`, `packages/shared-types/src/payloads/org-access.ts`
- `apps/api/src/modules/reports/reports.service.ts`
- [Admin reports](../codebase/CONVENTIONS.md#admin-reports)
